import { tournamentTestDatabase } from './tournament-test-database';
import { randomUUID } from 'node:crypto';
import { DEFAULT_COIN_ENTRY } from '@derasarium/shared';
import { CoinTournamentAccountingAdapter } from '../packages/server/src/accounting/coinTournamentAdapter';
import { finishNines, recoverNines, startNines, voidNines } from '../packages/server/src/competitions/ninesTournament';
import { readCatalogRooms, readMyCompetitions, readPlayerInstance } from '../packages/server/src/competitions/playerReadModel';
import { TournamentService } from '../packages/server/src/competitions/tournamentService';
import { pool } from '../packages/server/src/db/client';

let passes = 0;
let failures = 0;

function check(label: string, ok: unknown) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  if (ok) passes++;
  else failures++;
}

function errorCode(error: unknown) {
  return error instanceof Error ? error.message : undefined;
}

async function rejects(label: string, code: string, run: () => Promise<unknown>) {
  try {
    await run();
    check(label, false);
  } catch (error) {
    check(label, errorCode(error) === code);
  }
}

async function balance(userId: string) {
  const { rows: [row] } = await pool.query("SELECT COALESCE(SUM(amount),0)::int AS coins FROM ledger_entries WHERE user_id=$1 AND currency='COINS'", [userId]);
  return Number(row.coins);
}

async function table(id: string) {
  return (await pool.query(`SELECT ci.template_id,ci.currency,ci.rules_version,ci.status,t.* FROM competition_instances ci
    JOIN competition_tournaments t ON t.instance_id=ci.id WHERE ci.id=$1`, [id])).rows[0];
}

async function settlement(id: string) {
  return (await pool.query('SELECT * FROM coin_tournament_settlements WHERE competition_instance_id=$1', [id])).rows[0];
}

async function ledgerCount(id: string, action: 'entry' | 'refund' | 'prize') {
  return (await pool.query('SELECT count(*)::int AS n FROM ledger_entries WHERE reason=$1', [`coin_tournament_${action}:${id}`])).rows[0].n;
}

async function main() {
  const cleanup = await tournamentTestDatabase();
  try {
    const players = Array.from({ length: 10 }, (_, i) => `nines_test_${i}`);
    const first = players.slice(0, 4);
    const second = players.slice(4, 8);
    const unaffordable = players[8];
    const inactive = players[9];
    for (const player of players) {
      await pool.query("INSERT INTO users(id,username,password_hash,is_email_verified,status) VALUES($1,$1::text,'test-only',true,$2)",
        [player, player === inactive ? 'suspended' : 'active']);
      if (player !== unaffordable) {
        await pool.query("INSERT INTO ledger_entries(id,user_id,currency,amount,reason) VALUES($1,$2,'COINS',100,'nines_check_fixture')", [randomUUID(), player]);
      }
    }

    const blockedId = randomUUID();
    process.env.ENABLE_COIN_TOURNAMENTS = 'false';
    await rejects('Coin tournament flag blocks paid admission', 'TOURNAMENT_DISABLED', () => startNines(blockedId, first, DEFAULT_COIN_ENTRY, false));
    delete process.env.ENABLE_COIN_TOURNAMENTS;
    await rejects('a table with a repeated player is rejected', 'INVALID_NINES_ENTRANTS', () => startNines(blockedId, [first[0], first[0], first[2], first[3]], 1, false));
    await rejects('public table fee is fixed', 'INVALID_ENTRY_FEE', () => startNines(blockedId, first, 2, false));
    for (const badFee of [0, 1.5, 10001]) {
      await rejects(`private table rejects fee ${badFee}`, 'INVALID_ENTRY_FEE', () => startNines(blockedId, first, badFee, true));
    }
    await rejects('inactive account blocks the whole table', 'ACCOUNT_INACTIVE', () => startNines(blockedId, [...first.slice(0, 3), inactive], 1, false));
    await pool.query(`INSERT INTO commercial_risk_cases(id,user_id,status,signals,enforcement_action)
      VALUES('nines-test-block',$1,'RESTRICTED','[]','BLOCK_COMPETITIONS')`, [first[3]]);
    await rejects('competition risk restriction blocks the whole table', 'RISK_REVIEW_REQUIRED', () => startNines(blockedId, first, 1, false));
    await pool.query("UPDATE commercial_risk_cases SET status='CLEARED' WHERE id='nines-test-block'");
    await rejects('one short balance blocks the whole table', 'INSUFFICIENT_FUNDS', () => startNines(blockedId, [...first.slice(0, 3), unaffordable], 1, false));
    const blockedRows = await pool.query(`SELECT
      (SELECT count(*)::int FROM competition_instances WHERE id=$1) AS instances,
      (SELECT count(*)::int FROM coin_tournament_reservations WHERE competition_instance_id=$1) AS reservations`, [blockedId]);
    check('all rejected admissions leave entries and balances untouched', blockedRows.rows[0].instances === 0 && blockedRows.rows[0].reservations === 0 &&
      await ledgerCount(blockedId, 'entry') === 0 && (await Promise.all(first.map(balance))).every(coins => coins === 100));

    await pool.query(`ALTER TABLE coin_tournament_reservations ADD CONSTRAINT nines_check_fourth_entry
      CHECK (user_id <> 'nines_test_3') NOT VALID`);
    const rollbackId = randomUUID();
    let rolledBack = false;
    try {
      await startNines(rollbackId, first, 2, true);
    } catch (error) {
      rolledBack = (error as { constraint?: string }).constraint === 'nines_check_fourth_entry';
    } finally {
      await pool.query('ALTER TABLE coin_tournament_reservations DROP CONSTRAINT nines_check_fourth_entry');
    }
    check('failure on the fourth reservation rolls back earlier debits and the table', rolledBack && !(await table(rollbackId)) &&
      await ledgerCount(rollbackId, 'entry') === 0 && (await Promise.all(first.map(balance))).every(coins => coins === 100));

    const winningId = randomUUID();
    await Promise.all([startNines(winningId, first, 7, true), startNines(winningId, first, 7, true)]);
    await rejects('a changed fee cannot replay a table id', 'NINES_START_CONFLICT', () => startNines(winningId, first, 8, true));
    await rejects('a changed seat order cannot replay a table id', 'NINES_START_CONFLICT', () => startNines(winningId, [...first].reverse(), 7, true));
    const active = await table(winningId);
    const captured = await pool.query(`SELECT r.user_id,r.amount_coins,r.status FROM coin_tournament_reservations r
      JOIN competition_participants p ON p.instance_id=r.competition_instance_id AND p.user_id=r.user_id
      WHERE p.instance_id=$1 ORDER BY p.seat_index`, [winningId]);
    check('four captured entries preserve seat order and debit exactly once', active?.state === 'PLAYING' && active.status === 'ACTIVE' &&
      active.rules_version === 'joker-nines-v1' && active.currency === 'COINS' && active.terms.prizeMinor === 28 &&
      captured.rows.length === 4 && captured.rows.every((row, index) => row.user_id === first[index] && row.amount_coins === 7 && row.status === 'CAPTURED') &&
      await ledgerCount(winningId, 'entry') === 4 && (await Promise.all(first.map(balance))).every(coins => coins === 93));
    const generic = new TournamentService();
    await generic.recover();
    const hidden = await pool.query(`SELECT ct.enabled,p.template_id FROM competition_templates ct
      LEFT JOIN competition_products p ON p.template_id=ct.id WHERE ct.id=$1`, [active.template_id]);
    const bracket = await pool.query('SELECT 1 FROM competition_bracket_matches WHERE instance_id=$1', [winningId]);
    check('generic recovery leaves live Nines alone and there is no public room, product or duel bracket', (await table(winningId)).state === 'PLAYING' &&
      bracket.rowCount === 0 && hidden.rows[0]?.enabled === false && hidden.rows[0].template_id === null &&
      (await readCatalogRooms([active.template_id], first[0])).length === 0);
    await rejects('generic tournament join cannot enter a Nines template', 'TEMPLATE_NOT_FOUND', () => generic.join(active.template_id, second[0]));
    const adapter = new CoinTournamentAccountingAdapter(pool);
    const early = await adapter.settleCompetition({ competitionInstanceId: winningId, winnerUserId: first[0], prizeCoins: 28, idempotencyKey: `premature:${winningId}` });
    check('Coin adapter rejects payout before the Nines decision', !early.success && !(await settlement(winningId)));

    const winResults = first.map((userId, index) => ({ userId, score: [900, 600, 600, 1200][index], forfeited: index === 3 }));
    await rejects('a bad score cannot change a live table', 'INVALID_NINES_RESULTS', () => finishNines(winningId, [{ ...winResults[0], score: -1 }, ...winResults.slice(1)]));
    await rejects('a result containing a nonparticipant cannot change a live table', 'INVALID_NINES_RESULTS', () => finishNines(winningId, [{ ...winResults[0], userId: second[0] }, ...winResults.slice(1)]));
    const tieId = randomUUID();
    await startNines(tieId, second, 1, false);
    const tieResults = second.map((userId, index) => ({ userId, score: [500, 500, 200, 700][index], forfeited: index === 3 }));

    // Fail the accounting insert after each outcome has been saved by the domain.
    await pool.query(`CREATE FUNCTION fail_nines_check_accounting() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Injected Nines check accounting outage'; END; $$;
      CREATE TRIGGER fail_nines_check_accounting BEFORE INSERT ON coin_tournament_settlements
      FOR EACH ROW EXECUTE FUNCTION fail_nines_check_accounting();`);
    try {
      await rejects('payout outage leaves an accounting retry pending', 'ACCOUNTING_PENDING', () => finishNines(winningId, winResults));
      await rejects('refund outage leaves an accounting retry pending', 'ACCOUNTING_PENDING', () => finishNines(tieId, tieResults));
      await rejects('abandoning a decided winner retries its payout', 'ACCOUNTING_PENDING', () => voidNines(winningId));
      check('durable winner and tie decisions precede accounting', (await table(winningId)).state === 'FINALIZING' &&
        (await table(winningId)).winner_user_id === first[0] && (await table(tieId)).state === 'REFUNDING' &&
        (await table(tieId)).void_reason === 'NINES_TIED_FIRST' && !(await settlement(winningId)) && !(await settlement(tieId)));
    } finally {
      await pool.query('DROP TRIGGER fail_nines_check_accounting ON coin_tournament_settlements; DROP FUNCTION fail_nines_check_accounting()');
    }

    process.env.ENABLE_COIN_TOURNAMENTS = 'false';
    await recoverNines();
    delete process.env.ENABLE_COIN_TOURNAMENTS;
    await Promise.all([finishNines(winningId, [...winResults].reverse()), finishNines(winningId, winResults), voidNines(winningId)]);
    await finishNines(tieId, tieResults);
    await rejects('terminal payout rejects a changed result', 'NINES_RESULT_CONFLICT', () => finishNines(winningId, [{ ...winResults[0], score: 950 }, ...winResults.slice(1)]));
    const winner = await settlement(winningId);
    const refund = await settlement(tieId);
    check('recovery awards the whole pot to the highest eligible player once', winner?.outcome === 'SETTLED' && winner.winner_user_id === first[0] &&
      winner.total_captured_coins === 28 && winner.total_awarded_coins === 28 && await ledgerCount(winningId, 'prize') === 1 &&
      (await Promise.all(first.map(balance))).every((coins, index) => coins === (index === 0 ? 121 : 93)));
    check('a top tie refunds all seats once including the forfeited player', refund?.outcome === 'REFUNDED' && refund.winner_user_id === null &&
      refund.total_captured_coins === 4 && refund.total_awarded_coins === 0 && await ledgerCount(tieId, 'refund') === 4 &&
      (await Promise.all(second.map(balance))).every(coins => coins === 100));

    const wonView = await readPlayerInstance(winningId, first[0]);
    const wonHistory = (await readMyCompetitions(first[3])).find(row => row.id === winningId);
    const tieHistory = (await readMyCompetitions(second[0])).find(row => row.id === tieId);
    check('winner and forfeited player retain scores, shared placements and awarded prize in history', wonView?.resultKind === 'WIN' &&
      wonHistory?.winnerUserId === first[0] && wonHistory.participants[0]?.prizeWonMinor === 28 && wonHistory.participants[0]?.rank === 1 &&
      wonHistory.participants[1]?.rank === 2 && wonHistory.participants[2]?.rank === 2 && wonHistory.participants[3]?.score === 1200 &&
      wonHistory.participants[3]?.status === 'FORFEITED' && wonHistory.participants[3]?.rank === null);
    check('a private Nines receipt is unavailable to nonparticipants', await readPlayerInstance(winningId, second[0]) === null &&
      await readPlayerInstance(winningId) === null);
    check('tie history retains scores and ranks and marks all entries returned', tieHistory?.resultKind === 'VOID' &&
      tieHistory.participants[0]?.rank === 1 && tieHistory.participants[1]?.rank === 1 && tieHistory.participants[2]?.rank === 3 &&
      tieHistory.participants[3]?.score === 700 && tieHistory.participants[3]?.status === 'FORFEITED' &&
      tieHistory.participants.every((p: { entryReturned: boolean }) => p.entryReturned));

    const allForfeitId = randomUUID();
    await startNines(allForfeitId, first, 1, false);
    await finishNines(allForfeitId, winResults.map(result => ({ ...result, forfeited: true })));
    check('all-forfeited result returns all entries with no winner or prize', (await table(allForfeitId)).void_reason === 'NINES_NO_ELIGIBLE_WINNER' &&
      (await settlement(allForfeitId))?.outcome === 'REFUNDED' && await ledgerCount(allForfeitId, 'refund') === 4 &&
      await ledgerCount(allForfeitId, 'prize') === 0);

    const raceA = randomUUID();
    const raceB = randomUUID();
    const overlap = [second[0], second[1], second[2], first[0]];
    const competing = await Promise.allSettled([startNines(raceA, first, 1, false), startNines(raceB, overlap, 1, false)]);
    const survivor = competing[0].status === 'fulfilled' ? raceA : raceB;
    const loser = survivor === raceA ? raceB : raceA;
    check('concurrent tables sharing one player admit exactly one and debit no losers', competing.filter(r => r.status === 'fulfilled').length === 1 &&
      competing.some(r => r.status === 'rejected' && errorCode(r.reason) === 'NINES_PLAYER_BUSY') &&
      !(await table(loser)) && await ledgerCount(loser, 'entry') === 0 && await ledgerCount(survivor, 'entry') === 4);
    await recoverNines();
    check('recovery leaves a young active table alone', (await table(survivor)).state === 'PLAYING' && !(await settlement(survivor)));
    const future = Date.now() + 2 * 60 * 60_000 + 5000;
    await Promise.all([recoverNines(future), recoverNines(future)]);
    check('concurrent recovery refunds a stale table exactly once', (await table(survivor)).state === 'VOIDED' &&
      (await table(survivor)).void_reason === 'NINES_RECOVERY_TIMEOUT' && await ledgerCount(survivor, 'refund') === 4 &&
      (await settlement(survivor))?.outcome === 'REFUNDED');

    const abandonId = randomUUID();
    await startNines(abandonId, first, 1, false);
    await Promise.all([voidNines(abandonId), voidNines(abandonId)]);
    check('abandoned tables refund every entry once', (await table(abandonId)).void_reason === 'NINES_ABANDONED' &&
      await ledgerCount(abandonId, 'refund') === 4 && (await settlement(abandonId))?.outcome === 'REFUNDED');
    const gel = await pool.query(`SELECT (SELECT count(*)::int FROM sandbox_ledger_entries) AS sandbox,
      (SELECT count(*)::int FROM commercial_postings) AS commercial`);
    check('Nines never writes GEL ledger entries or commercial postings', gel.rows[0].sandbox === 0 && gel.rows[0].commercial === 0);
  } finally {
    await cleanup();
  }
}

main().catch(error => {
  console.error(error);
  failures++;
}).finally(() => {
  console.log(`\nNines tournament check: ${passes} passed, ${failures} failed`);
  process.exitCode = failures ? 1 : 0;
});
