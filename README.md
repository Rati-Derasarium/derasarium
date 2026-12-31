# Derasarium

Derasarium is a competitive skill-gaming platform for web, Android and iOS previews built on **Level 3 live server authority** — clients send control intent while the server owns physics, collisions, scoring, reconnects, and terminal outcomes.
The platform enforces strict dual-currency isolation between free non-monetary **COINS** (casual play and 2/4/8/16-player Coins Knockout Tournaments) and simulated **TEST / SANDBOX GEL** (zero real-world value, hidden from public UI by default).
Real-money payments, deposits, withdrawals, and commercial competitions remain hard-disabled (`REAL_MONEY_* = false`).

---

## Local practice

[Georgian Joker](docs/GEORGIAN_JOKER.md) offers four-player matchmaking, private tables and free and Coin single-table Nines tournaments at `/play/georgian-joker`. Solo play is available at `/practice/georgian-joker` and in the offline player. Fifteen games use two-player knockout brackets, including [Dusk Clash](docs/DUSK_CLASH.md), [Energy Fight](docs/ENERGY_FIGHT.md) and [Rock Paper Scissors](docs/ROCK_PAPER_SCISSORS.md). Nines uses a four-player table with the same Coin ledger and tournament history.

## Current mobile preview

[Phase 6 readiness](docs/PHASE6_READINESS.md) · [Mac setup](docs/MAC_QUICKSTART.md) · [Store checklist](packages/mobile/store/REVIEW.md)

The 0.7.0 (7) native preview uses the hosted staging site for online play. The staging release includes support for Google and Apple sign-in and updated receipt handling. Sign-in providers require separate configuration. Store submission remains on hold and production stays offline.

## Repository Map

| Path | Purpose |
|---|---|
| `packages/client/` | React 19 + Vite SPA (`@derasarium/client`), English UI copy (`en.json`), player UX, and [Derasarium Command Center](docs/COMMAND_CENTER.md) on the staff host. |
| `packages/mobile/` | [Offline practice and hosted online play](docs/MOBILE_ARCHITECTURE.md), [Android and iOS builds](docs/MOBILE_RELEASE.md) and [device checks](docs/MOBILE_TESTING.md). |
| `packages/server/` | Express + Socket.IO + Drizzle ORM / PostgreSQL backend (`@derasarium/server`), Level 3 authority runtime, matchmaking, and double-entry ledgers. |
| `packages/shared/` | Shared TypeScript protocol types, currency/tournament rules, game registry, and policy versions (`@derasarium/shared`). |
| `packages/theme/` | Shared design tokens and category colors (`@derasarium/theme`). |
| `games/` | 14 Level 3 certified browser games (`@derasarium/games`), including Competitive Sudoku. See `packages/shared/src/games/registry.ts`. |
| `scripts/` | Automated verification suites (`scripts/*-check.ts`, auto-discovered by `npm test`) covering schema parity, authority, accounting, security, tournaments, i18n, repo invariants, and UI contracts. |
| `docs/` | Living engineering, deployment, and legal-readiness documentation. |

---

## Quickstart

**Prerequisites:** Node.js `>= 22.12.0`, `npm 11.21.1` (pinned via `packageManager`), and PostgreSQL 17.

```bash
# 1. Install dependencies
npm install

# 2. Configure local environment files
cp packages/server/.env.example packages/server/.env
cp packages/client/.env.example packages/client/.env.local

# 3. Verify DATABASE_URL points to local PostgreSQL, then apply the migrations in packages/server/drizzle/meta/_journal.json
npm run db:migrate

# 4. Run backend (port 4000) and frontend (port 5173) in separate terminals
npm run start:server
npm --workspace=@derasarium/client run dev
```

### Verification Commands

```bash
# Typecheck shared, theme, games, server, scripts and client, then build the web client
npm run typecheck

# Client lint
npm --workspace=@derasarium/client run lint

# Full isolated regression suite (auto-discovers all scripts/*-check.ts; requires explicit loopback TEST_DATABASE_URL)
npm test

# Read-only checks only (no database writes)
npm run test:read-only
```

---

## Living Documentation

- **[Architecture & Games](docs/ARCHITECTURE.md)** — Level 3 server authority, the 15 certified games (`GAME_MANIFESTS`), dual-currency isolation (`COINS` vs. `TEST GEL`), knockout bracket rules, and `Asia/Tbilisi` monthly allowance resets.
- **[Deployment Runbook](docs/DEPLOYMENT.md)** — Staging/Production setup, database backup & Drizzle migration checklist, environment variables, and Vercel/Render safety guards.
- **[Legal & Launch Readiness](docs/LEGAL_REVIEW_REQUIRED.md)** — Open regulatory, operator, privacy, translation, and payment/KYC gates required before commercial real-money launch.
