import assert from "node:assert/strict";
import {
  GAME_MANIFEST_MAP,
  TIDEGLASS_DURATION_MS,
  type MatchResolvedPayload,
  type TideglassEndedPayload,
  type TideglassErrorPayload,
  type TideglassStatePayload,
} from "@derasarium/shared";
import { buildChart, isSolution, makePuzzle } from "../games/tideglass/rules";
import { TideglassPvpRuntime } from "../packages/server/src/matchmaking/tideglassPvp";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";

let passed = 0;
let failed = 0;
async function check(name: string, test: () => void | Promise<void>) {
  try {
    await test();
    passed++;
    console.log("PASS", name);
  } catch (err) {
    failed++;
    console.error("FAIL", name, err);
  }
}

function makeSocket(userId: string) {
  const events: Array<{ event: string; payload: unknown }> = [];
  const socket = {
    connected: true,
    data: { userId },
    emit(event: string, payload: unknown) {
      events.push({ event, payload });
      return true;
    },
  } as unknown as MatchmakingSocket;
  function last<T>(event: string) {
    return events.slice().reverse().find((entry) => entry.event === event)?.payload as T | undefined;
  }
  return {
    socket,
    state: () => last<TideglassStatePayload>("tideglass:state")!,
    error: () => last<TideglassErrorPayload>("tideglass:error")?.code,
    ended: () => last<TideglassEndedPayload>("tideglass:ended"),
    result: () => last<MatchResolvedPayload>("matchResolved"),
  };
}

const seed = 19_713;
const matchId = "test-duel";
const payload = { matchId };
const chart = (index: number) => buildChart(seed, index);
const solution = (index: number) => ({ ...payload, round: index, paths: chart(index).solution });

async function withDuel(test: (d: ReturnType<typeof duel>) => void | Promise<void>, failCompletion = false) {
  const d = duel(failCompletion);
  try {
    await test(d);
  } finally {
    d.runtime.close();
  }
}

function duel(failCompletion: boolean) {
  let now = 50_000;
  const p1 = makeSocket("u1");
  const p2 = makeSocket("u2");
  const completions: TideglassEndedPayload[] = [];
  const runtime = new TideglassPvpRuntime({
    clock: () => now,
    createChartSource: () => (index) => makePuzzle(seed, index),
  });
  runtime.startSession({
    matchId,
    p1: { userId: "u1", socket: p1.socket },
    p2: { userId: "u2", socket: p2.socket },
    onComplete(result) {
      completions.push(result);
      if (failCompletion) throw Error("Test completion failure");
    },
  });
  const startAt = p1.state().startsAtMs;
  const endAt = p1.state().endsAtMs;
  return { p1, p2, runtime, completions, startAt, endAt, setTime: (value: number) => { now = value; } };
}

async function main() {
  await check("Tideglass has certified practice, casual and tournament modes with a 180-second race", () => {
    const manifest = GAME_MANIFEST_MAP.tideglass;
    assert(manifest?.certified);
    assert.deepEqual(manifest.modes, ["practice", "casual", "tournament"]);
    assert.equal(manifest.genre, "puzzle");
    assert.equal(manifest.matchConfig.defaultDurationSec, 180);
    assert.equal(TIDEGLASS_DURATION_MS, 180_000);
  });

  await check("Charts are deterministic, consistently solvable and reject malformed submissions", () => {
    for (let i = 0; i < 32; i++) {
      const fixture = chart(i);
      assert.deepEqual(fixture.puzzle, makePuzzle(seed, i));
      assert(isSolution(fixture.puzzle, fixture.solution));
      assert(!isSolution(fixture.puzzle, fixture.solution.slice(1)));
      assert(!isSolution(fixture.puzzle, fixture.solution.map((path) => [...path, Number.NaN])));
    }
  });

  await check("Countdown withholds the chart and rejects early submissions", () => withDuel(({ p1, runtime, startAt, endAt, setTime }) => {
    assert.equal(p1.state().phase, "countdown");
    assert.equal(p1.state().puzzle.pairs.length, 0);
    assert.equal(endAt - startAt, 180_000);
    runtime.handleSubmit(p1.socket, solution(0));
    assert.equal(p1.error(), "NOT_STARTED");
    setTime(startAt);
    runtime.handleSync(p1.socket, payload);
    assert.equal(p1.state().phase, "playing");
    assert.deepEqual(p1.state().puzzle, chart(0).puzzle);
    assert(!("solution" in p1.state()) && !("seed" in p1.state()));
  }));

  await check("Seats advance independently through identical indexed charts and stale or future rounds cannot score", () => withDuel(({ p1, p2, runtime, startAt, setTime }) => {
    setTime(startAt);
    runtime.handleSubmit(p1.socket, solution(1));
    assert.equal(p1.error(), "WRONG_ROUND");
    runtime.handleSubmit(p1.socket, { ...solution(0), paths: [[]] });
    assert.equal(p1.error(), "INVALID_SOLUTION");
    runtime.handleSubmit(p1.socket, solution(0));
    const p1Next = p1.state().puzzle;
    assert.equal(p1.state().score, 1);
    assert.equal(p2.state().score, 0);
    assert.equal(p2.state().opponentScore, 1);
    assert.deepEqual(p2.state().puzzle, chart(0).puzzle);
    runtime.handleSubmit(p1.socket, solution(0));
    assert.equal(p1.error(), "WRONG_ROUND");
    assert.equal(p1.state().score, 1);
    runtime.handleSubmit(p2.socket, solution(0));
    assert.deepEqual(p2.state().puzzle, p1Next);
  }));

  await check("Reconnection carries progress and revokes the replaced socket", () => withDuel(({ p1, runtime, startAt, setTime }) => {
    setTime(startAt);
    runtime.handleSubmit(p1.socket, solution(0));
    const fresh = makeSocket("u1");
    assert(!runtime.rebindSocket(matchId, "u1", makeSocket("outsider").socket));
    assert(runtime.rebindSocket(matchId, "u1", fresh.socket));
    assert.equal(fresh.state().round, 1);
    assert.deepEqual(fresh.state().puzzle, chart(1).puzzle);
    runtime.handleSubmit(p1.socket, solution(1));
    assert.equal(p1.error(), "NOT_A_PARTICIPANT");
    runtime.handleForfeit(p1.socket, payload);
    assert.equal(p1.error(), "NOT_A_PARTICIPANT");
    runtime.handleSubmit(fresh.socket, solution(1));
    assert.equal(fresh.state().score, 2);
  }));

  await check("Expiry is exclusive and outranks competing terminal events", () => withDuel(({ p1, p2, runtime, completions, startAt, endAt, setTime }) => {
    setTime(startAt);
    runtime.handleSubmit(p1.socket, solution(0));
    setTime(endAt);
    runtime.handleSubmit(p2.socket, solution(0));
    runtime.handleForfeit(p1.socket, payload);
    runtime.forfeitByDisconnect(matchId, "u1");
    assert.deepEqual(completions, [{ matchId, winnerSeat: "p1", reason: "completed", scoreP1: 1, scoreP2: 0 }]);
    assert.equal(p2.ended()?.winnerSeat, "p1");
  }));

  await check("Equal scores settle as a draw at expiry", () => withDuel(({ p1, p2, runtime, completions, startAt, endAt, setTime }) => {
    setTime(startAt);
    runtime.handleSubmit(p1.socket, solution(0));
    runtime.handleSubmit(p2.socket, solution(0));
    setTime(endAt);
    runtime.handleSync(p2.socket, payload);
    assert.deepEqual(completions, [{ matchId, winnerSeat: null, reason: "completed", scoreP1: 1, scoreP2: 1 }]);
  }));

  await check("A forfeit preserves chart totals and awards the opponent the match", () => withDuel(({ p1, runtime, completions, startAt, setTime }) => {
    setTime(startAt);
    runtime.handleSubmit(p1.socket, solution(0));
    runtime.handleForfeit(p1.socket, payload);
    assert.deepEqual(completions, [{ matchId, winnerSeat: "p2", reason: "forfeit", scoreP1: 1, scoreP2: 0 }]);
  }));

  await check("Disconnect forfeits only an absent seat and handles callback failure once", () => withDuel(async ({ p1, p2, runtime, completions }) => {
    assert(!runtime.forfeitByDisconnect(matchId, "outsider"));
    assert(!runtime.forfeitByDisconnect(matchId, "u1"));
    Object.defineProperty(p1.socket, "connected", { value: false });
    assert(runtime.forfeitByDisconnect(matchId, "u1"));
    assert(!runtime.forfeitByDisconnect(matchId, "u1"));
    assert.equal(completions.length, 1);
    assert.equal(p2.ended()?.reason, "disconnect");
    assert.equal(p2.ended()?.winnerSeat, "p2");
  }, true));

  await check("A double disconnect records no winner", () => withDuel(({ p1, p2, runtime, completions }) => {
    Object.defineProperty(p1.socket, "connected", { value: false });
    Object.defineProperty(p2.socket, "connected", { value: false });
    assert(runtime.forfeitByDisconnect(matchId, "u1"));
    assert.equal(completions[0]?.winnerSeat, null);
    assert.equal(completions[0]?.reason, "disconnect");
  }));

  await check("Pending and completed receipts replay only to participants", () => withDuel(({ p1, runtime, endAt, setTime }) => {
    setTime(endAt);
    runtime.handleSync(p1.socket, payload);
    const fresh = makeSocket("u1");
    assert(runtime.rebindSocket(matchId, "u1", fresh.socket));
    assert.equal(fresh.ended()?.reason, "completed");
    assert.equal(fresh.result(), undefined);
    const result: MatchResolvedPayload = {
      matchId,
      outcome: "draw",
      you: { username: "You", score: 0, reason: "completed", status: "completed" },
      opponent: { username: "Opponent", score: 0, reason: "completed", status: "completed" },
      canRematch: true,
    };
    runtime.rememberResolution("u1", result);
    assert(!runtime.restoreResolvedMatch(makeSocket("outsider").socket, matchId));
    assert(runtime.restoreResolvedMatch(fresh.socket, matchId));
    assert.equal(fresh.result()?.outcome, "draw");
    assert.equal(fresh.result()?.canRematch, false);
  }));

  console.log("Tideglass duel: " + passed + " passed, " + failed + " failed");
  if (failed) process.exitCode = 1;
}

void main();

