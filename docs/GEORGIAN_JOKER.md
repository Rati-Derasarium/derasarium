# Georgian Joker

## Online tables

Open `/play/georgian-joker` from the web library. Guests can play with a signed guest ticket, and signed-in players use their account. Each person needs a distinct identity. Opening another tab with the same identity and choosing **Resume my table** transfers the seat.

- **Matchmaking** fills a public table in arrival order. Quick, Classic, Nines and Tournament each have their own queue. All four players must connect before the first deal.
- **Private table** lets a player host a format and share a link or 12-character code. Anyone with the code can join until the fourth seat fills. The code travels in the URL fragment. A full table closes to new players.
- **Tournament** offers separate Free and Coins queues with public entry and private hosting. Each table plays one set of four nine-card hands with the dealer’s last card as the indicator. Highest eligible total after bonuses wins. Tied leaders share the free title. Coin tables use the refund rule below.

Waiting tables expire after five minutes. Disconnecting removes a public queue entry immediately. A free private waiting seat is held for 12 seconds. Leaving or disconnecting from a waiting Coin table releases the seat immediately. During a game, reconnect within 60 seconds. A computer covers missed 30-second turns. Leaving, missing three consecutive turns while connected or exceeding the reconnect window forfeits the seat. The computer finishes the hand and remaining deals for forfeited players, who cannot win. Results remain available to connected players or by resume for up to three minutes.

The API owns the shuffle, legal moves, timers, scores and winners. A client receives its own hand and public information with positions rotated to place that player at the bottom. Only the current seat connection may act on the current revision. One API process runs the deals. Before broadcasting a change, it saves the hands, turn, bids, trick, scores, timeouts and forfeits to a private PostgreSQL checkpoint. Waiting lobbies expire on restart.

After a restart, the turn clock pauses for up to two minutes. Open the table again with the same account or guest ticket and choose **Resume my table** if the browser hasn't already reconnected. The clock resumes when everyone returns. After two minutes, missing players forfeit and the others continue with computer stand-ins. If nobody returns, a Coin table refunds all four entries. Graceful shutdown saves the remaining time. A sudden crash restores the time recorded at the last saved action, which can give the current player extra seconds. Free play has no ledger or tournament history.

## Coin Nines

Open `/play/georgian-joker#coins` and sign in. A public seat costs 1 Coin. A private host chooses 1–10,000 whole Coins per player. Invitees must confirm the server’s fee. All four entries fund one prize with no deductions. The highest eligible score wins the whole pot. A tie for first or no eligible winner returns every entry. A forfeited seat cannot win. A normal loss or forfeit alone does not earn a refund.

The fee confirmation authorizes the server to charge the entry when all four seats fill. There is no debit for waiting. The database checks account status, risk restrictions, active Nines membership and available balances while holding the tournament wallet locks. One transaction creates the instance, captures all four entries and records the seats and first deal. If admission fails, no one is charged. The deal starts only after commit.

After the last hand the server records the decision, scores, ranks and forfeits before the standard Coin tournament service pays or refunds the table. Players can reopen the standings in **History → Tournaments**. These receipts are participant-only. The Nines table uses no two-player bracket or Glicko rating. Private links operate through the Joker lobby and expire with the waiting table.

Recovery replays pending final decisions with their original tournament ID. A finished scorecard remains resumable for up to three minutes of server uptime. After the last viewer leaves or time expires, the server removes the checkpoint once settlement is confirmed. A sweep runs on startup and every minute to retry pending decisions. It refunds older interrupted games without checkpoints after two hours. Entry requires the existing Coin competition switches. Recovery remains available when entry is disabled.

## Solo practice

Open `/practice/georgian-joker` in the web client or choose Georgian Joker in the offline Board library. One player faces three computer opponents. Progress stays in the current browser tab or app session when storage is available. The record contains a seed and player decisions. Reloading replays those decisions and the deterministic opponents. Starting another table replaces the record.

## Table rules

The default Classic format follows [Pagat’s Georgian Joker rules](https://www.pagat.com/exact/joker.html). It has four sets. The deal grows from one card to eight, holds at nine for four hands, returns from eight to one, then ends with four more nines. Quick uses a single set of five through eight cards. Nines uses a single set of four nine-card hands. Quick is the default practice length.

- The black sixes become Jokers. The dealer rotates clockwise and the opener bids first. The dealer cannot make the total bids match the available tricks.
- Turn up the next card for trump, using the dealer’s last card on nines. A turned Joker means no trump. The optional solo First three setting draws on [the Georgian first-three variant](https://gogo.ge/en/how-to-play/joker). The opener chooses a suit or no trump before seeing the rest of the hand.
- Follow suit, then trump if possible. A Joker is always legal. A leading high Joker requires each opponent’s highest card of the named suit, but a trump can beat it when it names a different suit. The later of two high Jokers wins. A leading low Joker can win only by default.
- An exact bid earns 50 plus 50 per trick. An exact sweep earns 100 per trick instead. A miss earns 10 per trick taken. A perfect set adds the player’s best hand score from that set again.

## Scope and verification

The launch target is 16 titles. This is the first of four additions to the original twelve. Rock Paper Scissors and [Energy Fight](ENERGY_FIGHT.md) followed. [Dusk Clash](DUSK_CLASH.md) completes the lineup. The 30-day target is a planning assumption.

Run `node --import tsx scripts/joker-tables-check.ts` and `node --import tsx scripts/nines-table-check.ts` for server scenarios. Run `node --import tsx scripts/joker-restart-check.ts` for resumption and timeout coverage. The full disposable-database regression suite includes `scripts/joker-store-check.ts` and `scripts/nines-tournament-check.ts` for payment and recovery. With the local API and Vite running on loopback ports 4000 and 5173, run `node scripts/joker-online-browser.mjs` for four separate Chrome guests, private invitations, reconnects and a complete Nines tournament.

After building the web client, run `node scripts/georgian-joker-browser.mjs` for touch, layout, in-tab recovery and complete matches with accelerated opponent delays. Run `node --import tsx scripts/georgian-joker-check.ts` for the rules. The mobile smoke test also opens the table, bids and verifies the lead.

The original court sheet and back are printed textures. The renderer draws ranks and pips separately. Inspired by [Afterlight’s material workflow](https://developers.openai.com/blog/building-afterlight-with-astra), felt, paper grain, edge shadows and moving highlights use separate layers. No WebGL context is required for the table.
