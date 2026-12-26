# Krikbuzz Live

A real-time cricket match centre with AI commentary, over predictions, live leaderboard, moderated fan chat, and grounded **Ask the Match** Q&A — built for **India AI Open 2026 (Round 2 — Build)**.

> **Live Deployment:** https://krikbuzz-live-nf6b.onrender.com *(Render Free — Singapore)*
> **Repository:** https://github.com/siri-004/krikbuzz-live

---

## Three-Line Project Description

```text
Krikbuzz Live is a real-time cricket match centre featuring an always-live simulated match, persistent scoreboard, over predictions, live leaderboard, and moderated fan chat.
Built with React, Express, PostgreSQL, and native WebSockets, it delivers sub-second updates to 50+ concurrent clients with monotonic sequence numbers and zero-gap reconnect replay.
Gemini powers non-blocking ball-by-ball commentary, server-side chat moderation (HTTP 422), and grounded Ask the Match Q&A verified against stored SQL match data with deterministic fallbacks.
```

---

## Key Features

- **Authentication & Server-Side Roles (`M1`):** Signup/login with `bcryptjs` password hashing, HS256 Bearer JWT authentication, automatic `fan` role assignment (client-supplied roles ignored), and server-side `admin` enforcement on `POST /api/matches/:id/simulate`.
- **Always-Live Match & Deterministic Scoreboard (`M2`):** Persistent `demo` T10 match auto-simulated every 3 seconds, looping endlessly via `match_round` while keeping `seq` strictly monotonic forever. Tracks legal vs. illegal deliveries (`wide`, `noball`, `bye`, `legbye`), wickets, overs (`0.5 → 1.0`), and run rate inside PostgreSQL transactions.
- **Sub-Second Realtime & Zero-Gap Replay (`M3`):** Native WebSocket hub at `/ws?matchId=<id>&since=<seq>` with `REPLAYING → buffered drain → LIVE` transition guaranteeing exact ascending delivery order, zero gaps, and zero duplicates on reconnect. Tested with 50 simultaneous clients and 10 mid-stream reconnects (`p50=3ms, p95=6ms, max=6ms` locally; `p50=75ms, p95=150ms, max=160ms` clock-skew-corrected on live Render Singapore).
- **Predictions & Live Leaderboard (`M4`):** Pre-over bucket predictions (`0-5`, `6-10`, `11+`), server-side locking once the first ball of an over is bowled, PostgreSQL `UNIQUE` constraint preventing concurrent duplicates, automatic in-transaction `10 / 3 / 0` scoring at over end, and real-time WebSocket leaderboard updates.
- **Moderated Fan Chat (`M5`):** Persisted real-time match chat with a sliding-window rate limit (**5 messages / 10s per user → HTTP `429`** + `Retry-After`) and two-layer moderation (fast deterministic filter + Gemini JSON check → **HTTP `422`** blocking abusive content without persisting or broadcasting).
- **Non-Blocking AI Commentary & Grounded Ask the Match (`M6`):**
  - **Commentary:** Runs asynchronously *after* DB commit and WS broadcast (never delays live scores), uses single-ball data only, validates against false events, and skips external LLM calls when `0` WS clients are connected to protect free-tier quota.
  - **Ask the Match:** Computes a SQL `FACT_SHEET` as the single source of truth, blocks prompt injections/predictions/external trivia before calling Gemini, validates LLM numeric claims against the fact sheet, and falls back deterministically when the LLM is unavailable or ungrounded.
- **Mobile-First Responsive UI (`M7`):** React 19 + Tailwind CSS v4 with a Light default / Dark toggle Pitch Emerald broadcast theme, tabular numerals, desktop 2-column split (persistent Chat/Ask rail), mobile fixed bottom 5-tab bar, accessible focus/ARIA states, and strict Helmet CSP.

---

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 6, TypeScript 5.8, Tailwind CSS v4, `lucide-react` |
| Backend | Node.js 22+, Express 4, TypeScript 5.8, `zod`, `helmet`, `bcryptjs`, `jsonwebtoken` |
| Realtime | Native WebSockets (`ws`) behind an `EventBus` interface (Redis Pub/Sub ready) |
| Database | PostgreSQL (Supabase Free Tier, IPv4 Session Pooler) via `pg` |
| AI Provider | Google Gemini REST API (`gemini-3.5-flash-lite` fast + `gemini-2.5-flash` smart) |
| Hosting | Single-origin Render Free Web Service, Singapore region (serves React SPA, `/api/*`, and `/ws`) + 10-min `/api/health` keep-alive ping *(backup: Hugging Face Spaces Docker)* |
| Testing | Node built-in `node:test` + custom 50-client WS load & live-smoke scripts |

---

## Local Development Setup

### Prerequisites
- Node.js `>= 22.0.0` and `npm`
- A PostgreSQL database (recommended: Supabase Free Tier IPv4 Pooler URL)
- A free Google Gemini API key from [Google AI Studio](https://aistudio.google.com/)

### 1. Install Dependencies
```bash
git clone https://github.com/siri-004/krikbuzz-live.git
cd krikbuzz-live
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your values (never commit `.env`):
```bash
cp .env.example .env
```

Generate a strong JWT secret:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `PORT` | No | `3001` | Server port (set automatically by Render) |
| `ALLOWED_ORIGIN` | No | `""` | Comma-separated CORS origins (empty for single-origin) |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string (use Supabase IPv4 Session Pooler) |
| `DATABASE_SSL` | No | `false` | Set `true` for Supabase / managed Postgres |
| `JWT_SECRET` | Yes | — | HS256 signing secret (`>= 32` chars in production) |
| `JWT_EXPIRES_IN` | No | `24h` | Access token lifetime |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` / `SEED_ADMIN_NAME` | For seed | — | Optional seeded admin account |
| `SEED_FAN_EMAIL` / `SEED_FAN_PASSWORD` / `SEED_FAN_NAME` | For seed | — | Optional seeded fan account |
| `DEMO_MATCH_ID` | No | `demo` | Always-live match ID |
| `SIM_INTERVAL_MS` | No | `3000` | Simulator tick interval (`<= 3000` ms) |
| `SIM_ENABLED` | No | `true` | Enables automatic demo match simulator |
| `SIM_OVERS_PER_INNINGS` | No | `10` | Overs per innings for seeded demo match |
| `BALL_RETENTION_LIMIT` | No | `5000` | Balls retained during hourly old-round pruning |
| `LLM_PROVIDER` | No | `gemini` | Provider key (`gemini` implemented) |
| `GEMINI_API_KEY` | For live AI | `""` | Gemini key (falls back deterministically if omitted) |
| `GEMINI_MODEL_FAST` | No | `gemini-3.5-flash-lite` | Used for commentary & chat moderation |
| `GEMINI_MODEL_SMART` | No | `gemini-2.5-flash` | Used for Ask the Match |
| `LLM_MAX_RPM` | No | `10` | Client-side RPM budget guard |
| `LLM_COMMENTARY_TIMEOUT_MS` | No | `6000` | Async commentary request timeout |
| `LLM_MODERATION_TIMEOUT_MS` | No | `6000` | Chat moderation request timeout |
| `LLM_ASK_TIMEOUT_MS` | No | `6000` | Ask the Match request timeout |

### 3. Migrate & Seed Database
```bash
npm run migrate
npm run seed
```

### 4. Run Locally
**Single-origin production mode (recommended to test SPA + API + WS together):**
```bash
npm run build
npm start
# Open http://localhost:3001
```

**Split dev mode (hot reload):**
```bash
# Terminal 1
npm run dev:server
# Terminal 2
npm run dev:client
# Open http://localhost:5173 (proxies /api and /ws to :3001)
```

---

## Test Logins

Any visitor can register a new **Fan** account directly via **Sign Up** (`POST /api/auth/signup`). Seeded demo credentials are configured via environment variables (`SEED_FAN_EMAIL` / `SEED_FAN_PASSWORD` and `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`) and are intentionally **not** hardcoded in Git.

- **Fan account:** Sign up from the UI, or use your configured `SEED_FAN_EMAIL`
- **Admin account:** Configured via `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (for testing `POST /api/matches/demo/simulate` and the Admin Simulator bar)

*(For evaluators: provide demo test credentials through your submission portal rather than committing passwords into this public README.)*

---

## Testing & Verification

```bash
# Build client & server
npm run build

# Run all 60 unit + integration contract tests
npm test

# Verify 50 simultaneous WebSocket clients + 10 reconnects (<1s SLA)
npm run test:ws-load -- --url=http://localhost:3001 --matchId=demo --clients=50 --balls=4 --reconnect=10

# Verify live HTTP/API/SPA contracts (local or production URL)
node server/tests/live-smoke.mjs --url=http://localhost:3001
```

### Current Verification Status

| Requirement | Status | Verification Evidence |
|---|---|---|
| M1 — Auth & Roles | Verified | Unit + contract tests + live Supabase (`23505` dup, fan `403`, admin `200`) |
| M2 — Live Feed & Scoreboard | Verified | Unit (`scoring.test.ts`) + contract + live Supabase concurrent `seq` & replay |
| M3 — Realtime & Reconnection | **Verified (Live Render)** | 50-client WSS test on Render Singapore: `100%` received, `0` gaps/dups, 10 reconnects exact, clock-skew-corrected **`p50=75ms, p95=150ms, max=160ms`** (`< 1000ms` SLA) |
| M4 — Predictions & Leaderboard | Verified | Unit + contract + live Supabase concurrent dup `[201,409]`, lock-after-wide `409`, `10/3/0` scoring + WS push |
| M5 — Fan Chat & Moderation | Verified | Unit + contract + live Supabase (`422`, `429`) + live Gemini `gemini-3.5-flash-lite` (`MOD_CLEAN` / `MOD_TOXIC`) |
| M6 — AI Commentary & Ask | **Verified (Live Render)** | Unit + contract + live Render/Gemini (`source: ai` commentary, grounded `Ask`, refusal gate) |
| M7 — UX, Docs & Deployment | **Verified** *(manual incognito check recommended)* | Live Render URL deployed, `live-smoke.mjs` PASS, 60/60 tests, clean Git history, docs complete |

*(Optional G1 Redis Pub/Sub, G2 Innings Summary, and Bonus PWA/Push/Voice features are not yet implemented.)*

---

## Deployment (Render Free — Singapore + Supabase)

1. Push repository to GitHub (`siri-004/krikbuzz-live`).
2. Create a **New → Web Service** on [Render](https://render.com/) connected to `siri-004/krikbuzz-live`:
   - **Region:** `Singapore` (lowest latency to India & Supabase Asia-Pacific)
   - **Instance Type:** `Free` (`0.1 CPU`, `512 MB RAM`, spins down after `15 min` idle)
   - **Runtime:** `Node` (Node `>= 22.0.0` via `package.json` `engines`)
   - **Build Command:** `npm install --include=dev && npm run build` *(using `--include=dev` ensures `tsc` and `vite` install even when `NODE_ENV=production` is set!)*
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
3. In **Environment Variables**, add all required variables from `.env.example` (`NODE_ENV=production`, `DATABASE_URL` using **Supabase IPv4 Session Pooler**, `DATABASE_SSL=true`, `JWT_SECRET` ≥ 32 chars, `GEMINI_API_KEY`, `GEMINI_MODEL_FAST=gemini-3.5-flash-lite`, `GEMINI_MODEL_SMART=gemini-2.5-flash`, `SIM_ENABLED=true`, `SIM_INTERVAL_MS=3000`, `SEED_*`).
4. Configure a free external keep-alive cron (e.g., cron-job.org / UptimeRobot) hitting `GET https://<your-app>.onrender.com/api/health` every **10 minutes** to reduce 15-minute idle spin-downs.
5. After deployment, run live verification against your Render URL:
   ```bash
   node server/tests/live-smoke.mjs --url=https://<your-app>.onrender.com
   npm run test:ws-load -- --url=https://<your-app>.onrender.com --matchId=demo --clients=50 --balls=4 --reconnect=10
   ```
6. Open `https://<your-app>.onrender.com` in an **incognito browser window** on desktop and mobile widths to verify the complete end-to-end journey.

> **Backup Plan:** Render Free's `0.1 CPU` / `512 MB RAM` and 15-minute idle spin-down are free-tier constraints (no card required). The live 50-client WSS load test passed well under the `<1s` SLA (`max=160ms`). If cold starts or sustained load later become disruptive, deploy the same single-origin app to **Hugging Face Spaces (Docker)**.

---

## AI Usage Log

This project was built using **AI-assisted pair programming** under strict human review, engineering rules, and automated verification:
- **Code & Architecture Assistance:** Used to design the modular architecture, draft TypeScript/React modules, author unit/integration tests, and generate documentation drafts.
- **Independent Verification Performed:** All builds (`tsc`, `vite build`), 60 automated unit/integration tests, live Supabase database migrations/transactions, 50-client WebSocket load testing, and live Gemini API calls (which caught and fixed the `gemini-2.5-flash-lite` deprecation → `gemini-3.5-flash-lite` and the local Helmet `upgrade-insecure-requests` CSP issue) were executed directly against real services.
- **Runtime AI inside Krikbuzz Live:** Google Gemini (`gemini-3.5-flash-lite` for async ball commentary and fan chat moderation; `gemini-2.5-flash` for grounded Ask the Match). The LLM is never the source of truth for scores, predictions, roles, or match state.

---

## Security & Known Limitations

- `.env`, credentials, API keys, and passwords are excluded from Git and never exposed in frontend code.
- Gemini API keys are sent via the `x-goog-api-key` header (never URL query strings).
- Rate limiter and `EventBus` are single-instance in-memory implementations sized for a single Render Free instance (scaling path documented in [ARCHITECTURE.md](./ARCHITECTURE.md)).
- **Render Free hosting trade-offs:** `0.1 CPU`, `512 MB RAM`, and `15-minute` idle spin-down (mitigated by a 10-minute `/api/health` keep-alive ping, best-effort). Free-tier restart cycles or unpinged sleep pause the 3s simulator and add cold-start latency (~30–60s). Backup host: **Hugging Face Spaces (Docker)** if needed.
- `verifyAnswerNumbers` checks numeric token membership against the match fact sheet rather than full semantic entity-to-number binding; mitigated by strict JSON prompting and deterministic fallbacks.
- `useMatchLive` fetches only the latest 120 balls (`since = Math.max(0, lastSeq - 120)`) on initial load so long-running demo matches stay fast; note `GET /api/matches/:id/balls?since=<seq>` still caps responses at `1000` rows per call (`2000` max internally).
