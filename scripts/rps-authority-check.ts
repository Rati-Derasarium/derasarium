import assert from "node:assert/strict";
import { test as nodeTest, type TestContext } from "node:test";
import {
  RPS_MAX_ROUNDS,
  RPS_ROUND_DURATION_MS,
  RPS_SIGNS,
  rpsOutcome,
  type RpsEndedPayload,
  type RpsErrorPayload,
  type RpsSign,
  type RpsStatePayload,
} from "@derasarium/shared";
import { RpsPvpRuntime, type RpsMatchCompletion } from "../packages/server/src/matchmaking/rpsPvp";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";

// Emit the same per-case result as other node:test suites in run-regression.mjs.
function test(name: string, run: (context: TestContext) => void | Promise<void>) {
  nodeTest(name, async (context) => {
    await run(context);
    console.log("PASS " + name);
  });
}

const matchId = "rps-test";

function makePlayer(userId: string) {
  const messages: { event: string; payload: unknown }[] = [];
  const socket = {
    connected: true,
    data: { userId },
    emit(event: string, payload: unknown) { messages.push({ event, payload }); },
  } as unknown as MatchmakingSocket;
  const last = <T>(event: string) => messages.filter(message => message.event === event).at(-1)?.payload as T;
  return {
    socket,
    state: () => last<RpsStatePayload>("rps:state"),
    ended: () => last<RpsEndedPayload>("rps:ended"),
    error: () => last<RpsErrorPayload>("rps:error"),
  };
}

function setup(t: TestContext) {
  let now = 100_000;
  const a = makePlayer("a");
  const b = makePlayer("b");
  const runtime = new RpsPvpRuntime(() => now);
  const results: RpsMatchCompletion[] = [];
  t.after(() => runtime.close());
  runtime.startSession({
    matchId,
    p1: { userId: "a", socket: a.socket },
    p2: { userId: "b", socket: b.socket },
    onComplete: (result) => { results.push(result); },
  });
  const submit = (player: ReturnType<typeof makePlayer>, sign: RpsSign, round = player.state().round) =>
    runtime.handleSubmit(player.socket, { matchId, round, sign });
  const tick = (elapsed = RPS_ROUND_DURATION_MS) => { now += elapsed; };
  const sync = (player = a) => runtime.handleSync(player.socket, { matchId });
  return { a, b, results, runtime, submit, sync, tick };
}

test("all nine sign combinations resolve symmetrically", () => {
  for (const [index, a] of RPS_SIGNS.entries()) {
    assert.equal(rpsOutcome(a, a), "tie");
    const next = RPS_SIGNS[(index + 1) % RPS_SIGNS.length];
    assert.equal(rpsOutcome(a, next), "loss");
    assert.equal(rpsOutcome(next, a), "win");
  }
});

test("locks the first choice and reveals neither opponent sign until both seats have chosen", (t) => {
  const { a, b, submit, sync } = setup(t);
  assert.equal(submit(b, "paper"), true);
  sync();
  assert.equal(a.state().opponentLocked, true);
  assert.equal(a.state().lastRound, null);
  assert.equal(a.state().yourSign, null);
  assert.equal(JSON.stringify(a.state()).includes("paper"), false);
  assert.equal(submit(b, "scissors"), false);
  assert.equal(b.error().code, "ALREADY_LOCKED");
  assert.equal(b.state().yourSign, "paper");

  assert.equal(submit(a, "rock"), true);
  assert.equal(a.state().round, 2);
  assert.deepEqual(a.state().lastRound, {
    round: 1, yourSign: "rock", opponentSign: "paper", outcome: "loss", reason: "choices",
  });
  assert.equal(b.state().yourScore, 1);
  assert.equal(submit(a, "rock", 1), false);
  assert.equal(a.error().code, "WRONG_ROUND");
  assert.equal(submit(a, "rock", 3), false);
  assert.equal(a.error().code, "WRONG_ROUND");
});

test("rejects invalid signs and outsiders and protects a rebinding seat from its stale controller", (t) => {
  const { a, b, runtime, submit } = setup(t);
  assert.equal(submit(a, "lizard" as RpsSign), false);
  assert.equal(a.error().code, "INVALID_SIGN");
  assert.equal(submit(a, "rock"), true);
  const outsider = makePlayer("c");
  assert.equal(submit(outsider, "paper", 1), false);
  assert.equal(outsider.error().code, "NOT_A_PARTICIPANT");
  const replacement = makePlayer("a");
  assert.equal(runtime.rebindSocket(matchId, "b", replacement.socket), false);
  assert.equal(runtime.rebindSocket(matchId, "a", replacement.socket), true);
  assert.equal(replacement.state().yourSign, "rock");
  assert.equal(submit(a, "paper"), false);
  runtime.handleForfeit(a.socket, { matchId });
  assert.equal(submit(b, "scissors"), true);
  assert.equal(replacement.state().yourScore, 1);
});

test("keeps ties scoreless and completes once at three wins", (t) => {
  const { a, b, results, runtime, submit } = setup(t);
  submit(a, "rock");
  submit(b, "rock");
  assert.equal(a.state().lastRound?.outcome, "tie");
  assert.equal(a.state().yourScore, 0);
  for (let round = 2; round <= 4; round++) {
    submit(a, "rock", round);
    submit(b, "scissors", round);
  }
  assert.deepEqual(results, [{ winnerSeat: "p1", scoreP1: 3, scoreP2: 0, reason: "completed" }]);
  assert.equal(a.ended().outcome, "win");
  assert.equal(b.ended().outcome, "loss");
  assert.equal(a.ended().lastRound?.round, 4);
  assert.equal(submit(a, "paper", 4), false);
  assert.equal(a.error().code, "MATCH_ENDED");
  runtime.handleForfeit(b.socket, { matchId });
  assert.equal(results.length, 1);
});

test("a deadline gives the lone chooser a point without leaking the sign, and rejects late packets", (t) => {
  const { a, b, submit, tick } = setup(t);
  submit(b, "scissors");
  tick();
  assert.equal(submit(a, "rock", 1), false);
  assert.equal(a.error().code, "WRONG_ROUND");
  assert.equal(a.state().yourScore, 0);
  assert.equal(a.state().opponentScore, 1);
  assert.equal(a.state().lastRound?.outcome, "loss");
  assert.equal(a.state().lastRound?.opponentSign, null);
  assert.equal(b.state().lastRound?.yourSign, "scissors");
  assert.equal(b.state().lastRound?.reason, "timeout");
});

test("double inactivity ends without a winner even if one player was ahead", (t) => {
  const { a, b, results, submit, sync, tick } = setup(t);
  submit(a, "rock");
  submit(b, "scissors");
  tick();
  sync();
  assert.deepEqual(results, [{ winnerSeat: null, scoreP1: 1, scoreP2: 0, reason: "inactivity" }]);
  assert.equal(a.ended().winnerId, null);
});

test("the round limit retains a real lead and leaves equal scores drawn", (t) => {
  for (const hasLead of [false, true]) {
    const { a, b, results, submit } = setup(t);
    for (let round = 1; round <= RPS_MAX_ROUNDS; round++) {
      submit(a, "rock", round);
      submit(b, hasLead && round === 1 ? "scissors" : "rock", round);
    }
    assert.deepEqual(results, [{
      winnerSeat: hasLead ? "p1" : null,
      scoreP1: Number(hasLead),
      scoreP2: 0,
      reason: "round-limit",
    }]);
  }
});

test("a forfeit awards the other seat, conceals its unrevealed sign, and allows only participant receipt reads", (t) => {
  const { a, b, results, runtime, submit } = setup(t);
  submit(a, "rock");
  submit(b, "scissors");
  submit(b, "paper");
  runtime.handleForfeit(a.socket, { matchId });
  assert.deepEqual(results, [{ winnerSeat: "p2", scoreP1: 1, scoreP2: 0, reason: "forfeit" }]);
  assert.equal(a.ended().winnerId, "b");
  assert.equal(JSON.stringify(a.ended()).includes("paper"), false);
  const outsider = makePlayer("c");
  assert.equal(runtime.handleSync(outsider.socket, { matchId }), false);
  assert.equal(outsider.ended(), undefined);
  const replacement = makePlayer("b");
  assert.equal(runtime.handleSync(replacement.socket, { matchId }), true);
  assert.deepEqual(replacement.ended(), b.ended());
  assert.equal(submit(replacement, "rock", 2), false);
  assert.equal(results.length, 1);
});

test("reconnect fences a stale disconnect and grace expiry is terminal", (t) => {
  const { a, b, results, runtime } = setup(t);
  const replacement = makePlayer("b");
  assert.equal(runtime.rebindSocket(matchId, "b", replacement.socket), true);
  Object.assign(b.socket, { connected: false });
  assert.equal(runtime.forfeitByDisconnect(matchId, "b"), false);
  Object.assign(replacement.socket, { connected: false });
  assert.equal(runtime.forfeitByDisconnect(matchId, "b"), true);
  assert.deepEqual(results, [{ winnerSeat: "p1", scoreP1: 0, scoreP2: 0, reason: "disconnect" }]);
  assert.equal(a.ended().winnerId, "a");
});

test("cleanup prevents later callbacks and discards old receipts on shutdown", (t) => {
  const { a, b, results, runtime, submit, sync, tick } = setup(t);
  runtime.cleanupSession(matchId);
  tick();
  assert.equal(submit(a, "rock", 1), false);
  assert.equal(sync(), false);
  assert.equal(results.length, 0);
  runtime.startSession({
    matchId, p1: { userId: "a", socket: a.socket }, p2: { userId: "b", socket: b.socket },
    onComplete: (result) => { results.push(result); },
  });
  runtime.handleForfeit(a.socket, { matchId });
  assert.equal(sync(), true);
  runtime.close();
  assert.equal(sync(), false);
});
