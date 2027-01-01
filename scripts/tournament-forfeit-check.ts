import assert from 'node:assert/strict';
import type { FighterCheckpoint } from '../packages/server/src/matchmaking/fighterCheckpoint';
import type { PoolClient } from 'pg';
import { DUSK_GAME_ID, ENERGY_GAME_ID, ENERGY_AUTHORITY_VERSION, LEXIDUEL_PROTOCOL, type AuthorityOutcome, type LexiDuelStatePayload, type MatchResolvedPayload } from '@derasarium/shared';
import type { MatchmakingSocket } from '../packages/server/src/matchmaking/socketAuth';
import { displayGameScore } from '../packages/server/src/games/playerScores';

process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/tournament_forfeit_fixture';

async function main() {
  const { AuthorityRuntime } = await import('../packages/server/src/competitions/authorityRuntime');
  const { AuthorityStore, defaultAuthorityCapTicks } = await import('../packages/server/src/competitions/authorityStore');
  const { TournamentService } = await import('../packages/server/src/competitions/tournamentService');
  const { db, pool } = await import('../packages/server/src/db/client');
  const { createMatch, recoverOrphanMatches, resolveTideglassMatch, clearAllActiveMatchTimers } =
    await import('../packages/server/src/matchmaking/matches');
  const { lexiduelPvpRuntime } = await import('../packages/server/src/matchmaking/lexiduelPvp');
  const { energyPvpRuntime } = await import('../packages/server/src/matchmaking/energyPvp');
  const { duskPvpRuntime } = await import('../packages/server/src/matchmaking/duskPvp');
  let passed = 0, failed = 0;
  function check(name: string, actual: unknown, expected: unknown) {
    try {
      assert.deepEqual(actual, expected);
      console.log('PASS', name);
      passed++;
    } catch (error) {
      console.error('FAIL', name, error instanceof Error ? error.message : error);
      failed++;
    }
  }

  type Receipt = { result_id: string; user_id: string; reason: string; score: number; ticks: number };
  type Decision = [id: string, kind: string, winner: string | null, reason: string, receipts: string];
  let decision: Decision | undefined;
  const resultKindAndWinner = () => decision?.slice(1, 3);
  let receipts: Receipt[] = [];
  let gameId = 'tideglass';
  let forfeiter: string | undefined;
  let retiredRoom: { provenance: string; rules_version: string; state: string; game_id: string; completion_processed_at: boolean } | undefined;
  const player1 = 'first-user', player2 = 'second-user';
  const store = new AuthorityStore();
  const originalQuery = pool.query;
  const originalConnect = pool.connect;
  const originalFind = db.query.matchesHistory.findMany;
  const originalExecute = db.execute;
  const originalTransaction = db.transaction;
  const response = (rows: object[]) => ({ rows, rowCount: rows.length });
  const terminalResponse = (id: string): AuthorityOutcome => ({
    instanceId: id,
    status: 'SETTLED',
    winnerUserId: decision?.[2] ?? null,
    reason: decision?.[3] ?? 'FIXTURE',
  });
  pool.query = (async (query: string) => {
    if (query.startsWith('SELECT t.*,ci.status,')) return response(retiredRoom ? [{ ...retiredRoom }] : []);
    if (query.includes('lease_until<=clock_timestamp()')) return response([{ id: 'fixture' }]);
    throw Error('Unexpected pool query in no-database fixture');
  }) as typeof pool.query;
  store.transaction = async fn => fn({
    query: async (query: string, params: unknown[]) => {
      if (query.includes('AS healthy')) return response([{ healthy: false, game_id: gameId }]);
      if (query.startsWith('SELECT 1 FROM competition_authority_decisions')) return response(decision ? [decision] : []);
      if (query.includes('AS result_id')) return response(receipts);
      if (query.startsWith('INSERT INTO competition_authority_decisions')) decision = params as Decision;
      else if (!query.startsWith('UPDATE competition_authority_')) throw Error('Unexpected decision query');
      return response([]);
    },
  } as unknown as PoolClient);
  store.apply = async id => terminalResponse(id);

  const direct = AuthorityRuntime.prototype as unknown as {
    finishDirectPvpScore(run: {
      id: string; gameId: string; pvpKind: string; stopped: boolean; players: unknown[];
    }, winner: 'p1' | 'p2' | null, firstScore: number, secondScore: number, reason: string): Promise<void>;
  };
  const runtime = {
    store: {
      async result(_id: string, userId: string, score: number, ticks: number, reason: string) {
        receipts.push({ result_id: userId + '-result', user_id: userId, score, ticks, reason });
      },
    },
    async finish(run: { players: { pending: Promise<void> }[] }, _reason: string, lost?: string) {
      await Promise.all(run.players.map(player => player.pending));
      forfeiter = lost;
      // Stop at the crash boundary, after receipts but before any decision.
    },
  };
  async function capture(winner: 'p1' | 'p2' | null, reason: string, scoreP1 = 12, scoreP2 = 27) {
    receipts = [];
    const players = [player1, player2].map(userId => ({ userId, sessionId: userId, pending: Promise.resolve() }));
    await direct.finishDirectPvpScore.call(runtime, {
      id: 'fixture', gameId, pvpKind: gameId, stopped: false, players,
    }, winner, scoreP1, scoreP2, reason);
  }
  function socket(id: string, userId: string, isGuest = false) {
    const handlers = new Map<string, (body?: unknown) => void>();
    const events = new Map<string, unknown>();
    const fake = {
      id,
      connected: true,
      data: { userId, username: userId + '-name', isGuest },
      handshake: { auth: { energyVersion: ENERGY_AUTHORITY_VERSION, lexiVersion: LEXIDUEL_PROTOCOL } },
      on(event: string, handler: (body?: unknown) => void) { handlers.set(event, handler); },
      emit(event: string, body: unknown) { events.set(event, body); },
      get volatile() { return fake; },
    };
    return {
      socket: fake as unknown as MatchmakingSocket,
      receive: (event: string, body?: unknown) => handlers.get(event)?.(body),
      disconnect() { fake.connected = false; handlers.get('disconnect')?.(); },
      lexiState: () => events.get('lexiduel:state') as LexiDuelStatePayload | undefined,
      result: () => events.get('matchResolved') as MatchResolvedPayload | undefined,
    };
  }

  try {
    const tournament = new TournamentService();
    const retirementFixture = tournament as unknown as { processUnlocked(id: string): Promise<void> };
    const retireAttempts: Array<[string, string | undefined]> = [];
    tournament.requestVoid = async (_id, reason, state) => {
      retireAttempts.push([reason, state]);
      return false;
    };
    const retiredGameId = 'penalty-clash';
    for (const provenance of ['COINS', 'SANDBOX']) {
      retiredRoom = { provenance, rules_version: 'penalty-clash-rv001-v1', state: 'CAPTURING', game_id: retiredGameId, completion_processed_at: false };
      await retirementFixture.processUnlocked('retired-tournament');
      check('Known retired ' + provenance + ' rules use existing guarded recovery', retireAttempts.splice(0), [['TEMPLATE_RETIRED', 'CAPTURING']]);
      retiredRoom.rules_version = 'penalty-clash-rv002-v1';
      await retirementFixture.processUnlocked('retired-tournament');
      check('Unknown retired ' + provenance + ' version stays fenced without requesting refunds', retireAttempts, []);
      retiredRoom.rules_version = 'penalty-clash-rv001-v1';
      retiredRoom.state = 'SETTLED';
      retiredRoom.completion_processed_at = true;
      await retirementFixture.processUnlocked('retired-tournament');
      check('Settled retired ' + provenance + ' room remains untouched', retireAttempts, []);
    }
    retiredRoom = undefined;

    for (const game of ['rock-paper-scissors', 'tideglass', 'memory-heist', 'lexiduel', 'spot-the-difference', ENERGY_GAME_ID]) {
      gameId = game;
      for (const reason of ['forfeit', 'disconnect']) {
        for (const winner of ['p1', 'p2'] as const) {
          const winningUser = winner === 'p1' ? player1 : player2;
          const losingUser = winner === 'p1' ? player2 : player1;
          const label = [game, reason, winner].join(' ');
          await capture(winner, reason);
          check(label + ' records the departing player only', [
            forfeiter,
            receipts.find(receipt => receipt.user_id === losingUser)?.reason,
            receipts.find(receipt => receipt.user_id === winningUser)?.reason,
          ], [losingUser, 'FORFEIT', 'OPPONENT_FORFEIT']);
          for (const order of ['forward', 'reverse']) {
            if (order === 'reverse') receipts.reverse();
            decision = undefined;
            await store.recover();
            check(label + ' recovers ' + order + ' receipts', resultKindAndWinner(), ['FORFEIT', winningUser]);
          }
        }
      }
    }

    gameId = 'tideglass';
    await capture('p1', 'disconnect', 0, 3);
    decision = undefined;
    await store.recover();
    check('Tideglass recovers a forfeit without inventing solved charts for the winner', [
      receipts.map(r => displayGameScore(gameId, r.score, 'receipt')), resultKindAndWinner(),
    ], [[0, 3], ['FORFEIT', player1]]);
    for (const game of [ENERGY_GAME_ID, DUSK_GAME_ID]) {
      gameId = game;
      await capture('p1', 'forfeit', 25, 90);
      decision = undefined;
      await store.recover();
      check(gameId + ' preserves both health totals when the player ahead forfeits', [
        receipts.map(r => displayGameScore(gameId, r.score, 'receipt')), resultKindAndWinner(),
      ], [[25, 90], ['FORFEIT', player1]]);
      await capture('p2', 'completed', 25, 90);
      decision = undefined;
      await store.recover();
      check(gameId + ' recovers a completed timeout with the higher health winning', [
        receipts.map(r => r.score), resultKindAndWinner(),
      ], [[25, 90], ['WIN', player2]]);
      await capture(null, 'completed', 75, 75);
      decision = undefined;
      await store.recover();
      check(gameId + ' recovers equal health as a draw', resultKindAndWinner(), ['DRAW', null]);
    }
    for (const reasons of [['FORFEIT'], ['FORFEIT', 'FORFEIT'], ['OPPONENT_FORFEIT', 'OPPONENT_FORFEIT']]) {
      receipts = reasons.map((reason, index) => ({
        result_id: String(index), reason, user_id: [player1, player2][index], score: index + 1, ticks: 1,
      }));
      decision = undefined;
      await store.recover();
      check('fails safe with ' + reasons.join(' and '), resultKindAndWinner(), ['VOID', null]);
    }
    decision = undefined;
    gameId = 'penalty-clash';
    receipts = [player1, player2].map(userId => ({
      result_id: userId + '-archived', user_id: userId, score: 1_000_000_000, ticks: 1, reason: 'BOTH_INACTIVE',
    }));
    await store.recover();
    check('Archived double inactivity recovers a draw', resultKindAndWinner(), ['DRAW', null]);
    for (const source of ['receipt', 'tournament-history'] as const) {
      check('Archived double inactivity preserves 0-0 in ' + source,
        receipts.map(r => displayGameScore(gameId, r.score, source)), [0, 0]);
    }
    decision = undefined;
    receipts = receipts.map(r => ({ ...r, score: 0 }));
    await store.recover();
    check('Legacy inactive zero pair still recovers a draw', resultKindAndWinner(), ['DRAW', null]);
    decision = undefined;
    receipts[1]!.score = 1_000_000_000;
    await store.recover();
    check('Mixed inactive receipt formats fail closed', resultKindAndWinner(), ['VOID', null]);
    decision = undefined;
    receipts = receipts.map(r => ({ ...r, score: 1_000_000_001 }));
    await store.recover();
    check('Nonzero inactive receipt pair fails closed', resultKindAndWinner(), ['VOID', null]);

    for (const game of ['2048-blitz', 'prism-drop', 'neon-snake', 'stack-tower']) {
      check(game + ' authority cap matches the tournament timer', defaultAuthorityCapTicks(game),
        (game === 'stack-tower' ? 180 : 120) * 60);
    }

    let reconnectGame = 'tideglass';
    const reconnectStore = {
      async create(instanceId: string) {
        return {
          id: 'reconnect-run', instanceId, matchId: 'reconnect-match', gameId: reconnectGame,
          version: 'fixture', seed: 127, readyMs: 1_000, capTicks: 10_800,
          sessions: [player1, player2].map(userId => ({ userId, sessionId: userId })),
        };
      },
      async activateDirectRun() { return { startAt: Date.now(), deadline: Date.now() + 360_000 }; },
      ...runtime.store,
      async decide(id: string, reason: string, lost?: string) {
        forfeiter = lost;
        return { ...terminalResponse(id), reason };
      },
      async close() {},
    };
    for (const game of ['tideglass', ENERGY_GAME_ID, DUSK_GAME_ID]) {
      reconnectGame = game;
      const authority = new AuthorityRuntime(reconnectStore as unknown as InstanceType<typeof AuthorityStore>);
      try {
        receipts = [];
        const a = socket('a', player1), b = socket('b', player2), resumed = socket('a-resumed', player1);
        for (const control of [a.socket, b.socket]) {
          authority.register(control);
          authority.registerCompetitionSocket(control.data.userId, 'reconnect-fixture', control);
        }
        const run = await authority.create('reconnect-fixture');
        if (game === DUSK_GAME_ID) {
          const payload = { matchId: run.matchId };
          duskPvpRuntime.handleSync(a.socket, payload);
          duskPvpRuntime.handleForfeit(a.socket, payload);
          check('Dusk tournament forfeit waits for both ready seats', [run.stopped, receipts.length], [false, 0]);
          duskPvpRuntime.handleSync(b.socket, payload);
        }
        a.disconnect();
        authority.tick(run);
        authority.register(resumed.socket);
        resumed.receive('authority:resume', { instanceId: run.instanceId });
        await Promise.resolve();
        authority.tick(run);
        check(game + ' reconnect within grace retains the active seat', [
          run.players[0].socket?.id, run.players[0].disconnectedAt, receipts.length,
        ], [resumed.socket.id, null, 0]);
        resumed.disconnect();
        run.players[0].disconnectedAt = performance.now() - 16_000;
        authority.tick(run);
        await Promise.all(run.players.map(player => player.pending));
        await Promise.resolve();
        check(game + ' expired grace after reconnect forfeits that seat once', [
          forfeiter, receipts.length, receipts.find(receipt => receipt.user_id === player1)?.reason,
        ], [player1, 2, 'FORFEIT']);
        authority.tick(run);
        check(game + ' terminal tournament tick cannot issue more receipts', receipts.length, 2);
      } finally {
        authority.close();
      }
    }

    let savedMatch: Record<string, unknown> | undefined;
    db.execute = (async () => response([])) as unknown as typeof db.execute;
    // Exercise the real boot and publication path without a database connection.
    let owner: unknown;
    let savedFrame: FighterCheckpoint | undefined;
    let settledFrame: FighterCheckpoint | undefined;
    pool.connect = (async () => ({
      release() {},
      async query(sql: string, params: unknown[]) {
        if (['BEGIN','COMMIT','ROLLBACK'].includes(sql)) return response([]);
        if (sql.startsWith('INSERT INTO rps_checkpoint_owner')) {
          owner = params[0];
          return response([]);
        }
        if (sql.startsWith('SELECT singleton FROM rps_checkpoint_owner')) {
          assert.ok(owner && params[0] === owner);
          return response([{}]);
        }
        if (sql.startsWith('UPDATE fighter_checkpoints')) {
          assert.equal(params[0], savedFrame?.matchId);
          assert.equal(params[2], savedFrame!.revision + 1);
          savedFrame = params[3] as FighterCheckpoint;
          return response([{}]);
        }
        throw Error('Unexpected checkpoint query');
      },
    })) as unknown as typeof pool.connect;
    db.query.matchesHistory.findMany = (async () => []) as unknown as typeof originalFind;
    await recoverOrphanMatches();
    db.transaction = (async (fn: (tx: unknown) => Promise<unknown>) => fn({
      insert: () => ({ values: (match: Record<string, unknown>) => {
        if ('data' in match) {
          savedFrame = match.data as FighterCheckpoint;
          return;
        }
        savedFrame = settledFrame = undefined;
        savedMatch = match;
        return { onConflictDoNothing: () => ({ returning: async () => [match] }) };
      } }),
      execute: async () => response(savedMatch ? [savedMatch] : []),
      update: () => ({ set: (values: Record<string, unknown>) => ({
        where: async () => { settledFrame = savedFrame; Object.assign(savedMatch!, values); },
      }) }),
    })) as typeof db.transaction;
    for (const game of ['lexiduel', 'tideglass', ENERGY_GAME_ID, DUSK_GAME_ID] as const) {
      for (const reason of ['forfeit', 'disconnect'] as const) {
        for (const winnerSeat of ['p1', 'p2'] as const) {
          const p1 = socket('casual-first', player1, true), p2 = socket('casual-second', player2, true);
          const entries = [p1, p2].map(p => ({ socket: p.socket, ...p.socket.data, currency: 'COINS' as const, stake: 0 }));
          const id = await createMatch(game, entries[0], entries[1], 127);
          assert.ok(id, game + ' match created');
          const winner = winnerSeat === 'p1' ? p1 : p2;
          const loser = winnerSeat === 'p1' ? p2 : p1;
          if (game === 'lexiduel') {
            const state = loser.lexiState();
            assert.ok(state, 'zero-guess match has live LexiDuel state');
            if (reason === 'disconnect') lexiduelPvpRuntime.forfeitByDisconnect(id, loser.socket.data.userId);
            else lexiduelPvpRuntime.handleForfeit(loser.socket, { matchId: id, roundId: state.roundId });
            await new Promise<void>(resolve => setImmediate(resolve));
            check('LexiDuel casual ' + reason + ' ' + winnerSeat + ' records no synthetic point', [
              savedMatch?.scoreP1, savedMatch?.scoreP2, winner.result()?.you.score,
            ], [0, 0, '0 letter points']);

            gameId = game;
            await capture(winnerSeat, reason, 0, 0);
            decision = undefined;
            await store.recover();
            check('LexiDuel tournament ' + reason + ' ' + winnerSeat + ' recovers the 0:0 forfeit', [
              receipts.map(receipt => receipt.score), resultKindAndWinner(),
            ], [[0, 0], ['FORFEIT', winner.socket.data.userId]]);
          } else if (game === 'tideglass') {
            await resolveTideglassMatch(id, { matchId: id, reason, winnerSeat, scoreP1: 25, scoreP2: 10 });
          } else {
            const duel = game === DUSK_GAME_ID ? duskPvpRuntime : energyPvpRuntime;
            duel.handleSync(p1.socket, { matchId: id });
            duel.handleSync(p2.socket, { matchId: id });
            if (reason === 'disconnect') {
              loser.disconnect();
              duel.forfeitByDisconnect(id, loser.socket.data.userId);
            } else {
              duel.handleForfeit(loser.socket, { matchId: id });
            }
            await new Promise<void>(resolve => setImmediate(resolve));
            check(game + ' casual ' + reason + ' ' + winnerSeat + ' persists before settlement',
              [settledFrame?.matchId, settledFrame?.completion?.reason, settledFrame?.completion?.winnerSeat],
              [id, reason, winnerSeat]);
            check(game + ' casual ' + reason + ' ' + winnerSeat + ' records both health totals',
              [savedMatch?.scoreP1, savedMatch?.scoreP2, winner.result()?.you.score], [100, 100, 100]);
          }
          check(game + ' casual ' + reason + ' ' + winnerSeat, [
            savedMatch?.status, savedMatch?.winnerId, winner.result()?.outcome, winner.result()?.opponent.status,
          ], [reason === 'disconnect' ? 'DISCONNECTED' : 'FORFEITED', winner.socket.data.userId, 'win', 'forfeited']);
        }
      }
    }
    const a = socket('idle-a', player1, true), b = socket('idle-b', player2, true);
    const entries = [a, b].map(p => ({ socket: p.socket, ...p.socket.data, currency: 'COINS' as const, stake: 0 }));
    const idleId = await createMatch('tideglass', entries[0], entries[1], 127);
    assert.ok(idleId, 'idle match created');
    await resolveTideglassMatch(idleId, { matchId: idleId, reason: 'disconnect', winnerSeat: null, scoreP1: 0, scoreP2: 1 });
    check('Tideglass casual double disconnect retains no winner', [
      savedMatch?.status, savedMatch?.winnerId, a.result()?.outcome, b.result()?.outcome,
    ], ['ABORTED', null, 'void', 'void']);
  } finally {
    energyPvpRuntime.close();
    duskPvpRuntime.close();
    clearAllActiveMatchTimers();
    db.execute = originalExecute;
    db.transaction = originalTransaction;
    pool.query = originalQuery;
    pool.connect = originalConnect;
    db.query.matchesHistory.findMany = originalFind;
    await store.close();
    await pool.end();
  }
  console.log('Tournament forfeit recovery: ' + passed + ' PASS, ' + failed + ' FAIL');
  process.exitCode = failed ? 1 : 0;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
