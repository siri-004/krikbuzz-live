# Krikbuzz Live — System Architecture

This document describes the architecture, data model, realtime replay algorithm, AI grounding pipeline, trade-offs, and 100,000-fan scaling analysis for **Krikbuzz Live**.

---

## 1. System Architecture Diagram

Krikbuzz Live is deployed as a **single-origin modular monolith**: one Node.js 22 HTTP server serves the built React SPA (`client/dist`), REST APIs (`/api/*`), and native WebSocket hub (`/ws`), eliminating CORS/WSS origin issues while keeping clean module boundaries.

```mermaid
flowchart TB
    subgraph Clients["Clients (Browser / Mobile / Automated Eval)"]
        UI["React 19 Mobile-First SPA"]
        WSClient["Native WebSocket Clients (50+)"]
    end

    subgraph Server["Single-Origin Node.js Service (Express + ws)"]
        HTTP["Express REST API (/api/*)"]
        Static["Static SPA (client/dist)"]
        WSHub["WsHub (/ws?matchId=...&since=...)"]
        Auth["JWT & Role Middleware"]
        Rate["Sliding-Window Rate Limiter"]
        Sim["BallSimulator (3s sequential loop)"]
        Score["Deterministic Cricket Scoring Engine"]
        Pred["PredictionService (lock + 10/3/0)"]
        Bus["EventBus Interface (InMemoryEventBus)"]
        Comm["CommentaryWorker (async, 0-client guard)"]
        Mod["ChatModerator (local + LLM)"]
        Ask["AskMatchService (FactSheet + LLM + verifier)"]
    end

    subgraph External["Persistent & External Services"]
        PG[("Supabase PostgreSQL (IPv4 Pooler)")]
        LLM["Google Gemini API (x-goog-api-key)"]
    end

    UI -->|HTTPS JSON + Bearer JWT| HTTP
    UI -->|Initial Load| Static
    WSClient <-->|WSS JSON Events| WSHub

    HTTP --> Auth
    HTTP --> Rate
    HTTP --> Pred
    HTTP --> Mod
    HTTP --> Ask
    HTTP --> Score
    HTTP --> PG

    Sim --> Score
    Sim -->|Single Transaction + FOR UPDATE| PG
    Sim -->|Post-commit publish| Bus
    Sim -.->|Fire-and-forget enqueue| Comm

    Bus --> WSHub
    WSHub -->|Chunked Replay seq > since| PG

    Mod --> LLM
    Mod --> PG
    Mod -->|Approved only| Bus
    Ask --> PG
    Ask --> LLM
    Comm --> LLM
    Comm -->|Update commentary| PG
    Comm -->|Patch event| Bus
```

---

## 2. Frontend Architecture (`client/src/`)

- **Framework:** React 19 + Vite 6 + TypeScript 5.8 + Tailwind CSS v4 (`@tailwindcss/vite`) + `lucide-react`.
- **Design System:** Light default / manual Dark mode toggle powered by CSS custom properties (`index.css`) with Pitch Emerald primary accent (`#0F7A4D`), Signal Amber boundaries, Broadcast Crimson wickets/errors, and `tabular-nums` for jitter-free score updates.
- **State & Transport Separation:**
  - `types.ts`: Shared TypeScript contracts mirroring backend payloads verbatim.
  - `lib/api.ts`: Typed `fetch` wrapper attaching Bearer JWT and normalizing `ApiError` (`status`, `code`, `retryAfterSec`).
  - `lib/wsClient.ts`: Native WebSocket manager handling `lastSeq` persistence (`sessionStorage`), duplicate suppression (`seq <= lastSeq`), online/offline listeners, exponential backoff + jitter (`250ms → 5s`), and honest status (`connecting | live | reconnecting | offline`).
  - `hooks/useTheme.ts`, `useAuth.ts`, `useMatchLive.ts`: Isolate theme, auth session, and live match event reduction from presentational components.
- **Responsive Shell:** Single-screen app keeping the WebSocket permanently open across tab switches — **desktop** 2-column broadcast split (Scoreboard + Feed/Predict/Leaderboard left, sticky Chat/Ask AI rail right) and **mobile/tablet** fixed bottom 5-tab navigation bar.

---

## 3. Backend Architecture (`server/src/`)

- **Composition Root (`index.ts`):** Boots Express, `WsHub`, `BallSimulator`, `CommentaryWorker`, `ChatModerator`, `AskMatchService`, and `PredictionService`, with graceful `SIGTERM`/`SIGINT` shutdown for Render container restarts and redeploys.
- **Express Factory (`app.ts`):** Pure factory enabling full contract tests on ephemeral ports without starting the simulator. Applies Helmet CSP (`script-src 'self'`, Google Fonts, same-origin `ws:`/`wss:`, `upgrade-insecure-requests` enabled in production only), `64kb` JSON limit, parameterized SQL everywhere, and consistent JSON error handling.
- **Domain Modules (`core/`):**
  - `scoring.ts`: Pure deterministic cricket state machine (legal vs. illegal deliveries, strike rotation, end-of-over swap, `0.5 → 1.0` rollover, safe run rate at 0 balls, innings/round transitions).
  - `ballService.ts`: Atomic `BEGIN → SELECT ... FOR UPDATE → insert ball → update match pointer → score ended over → COMMIT` pipeline. Publishes to `EventBus` **strictly after commit** so no client can ever receive an unpersisted ball. Includes hourly pruning of old completed rounds while preserving `matches.last_seq` monotonically forever.
  - `simulator.ts`: Sequential `setTimeout` loop (never overlapping `setInterval`) driving match `demo` every `3000ms`.
  - `predictions.ts`: Pure bucket classification/scoring (`10`/`3`/`0`) + PostgreSQL service enforcing server-side over locking and `UNIQUE` constraint duplicate rejection (`23505 → 409`).
  - `eventBus.ts`: Channel pub/sub interface (`InMemoryEventBus`) decoupled so a Redis Pub/Sub adapter (`G1`) can drop in without altering `WsHub` or `BallService`.
  - `wsHub.ts`: Manages per-match sockets, chunked DB replay, buffering, pre-serialized fan-out, 30s ping/pong heartbeat, and 1 MB `bufferedAmount` slow-client protection.
- **AI Modules (`ai/`):**
  - `llmClient.ts`: Gemini REST client using `x-goog-api-key` header, `AbortController` timeouts, sliding-window RPM quota guard (reserving slots for high-priority moderation & Ask calls), and a 30s circuit breaker after 5 consecutive failures.
  - `commentary.ts`: Async non-blocking worker with 0-client quota guard, concurrency cap (`maxInFlight: 2`), ball-event consistency check, and honest `ai`/`fallback` labels.
  - `moderation.ts`: Two-layer filter (fast normalized regex pre-filter + Gemini JSON toxicity check).
  - `factSheet.ts`: Pure SQL-backed aggregator computing exact match statistics, ties, bowler-attributed runs (excluding byes/leg-byes), overs, and fall of wickets.
  - `askMatch.ts`: Four-gate anti-hallucination pipeline.

---

## 4. Database Model (PostgreSQL)

```mermaid
erDiagram
    USERS ||--o{ PREDICTIONS : submits
    USERS ||--o{ CHAT_MESSAGES : sends
    MATCHES ||--o{ BALLS : records
    MATCHES ||--o{ PREDICTIONS : hosts
    MATCHES ||--o{ CHAT_MESSAGES : hosts

    USERS {
        uuid id PK
        text email UK
        text password_hash
        text name
        text role "fan | admin"
        timestamptz created_at
    }
    MATCHES {
        text id PK "demo"
        text title
        text team_a
        text team_b
        text status
        int max_overs
        int match_round "increments on loop"
        int current_innings "1 or 2"
        int current_over "1-based"
        bigint last_seq "monotonic forever"
        jsonb team_a_roster
        jsonb team_b_roster
        timestamptz updated_at
    }
    BALLS {
        bigserial id PK
        text match_id FK
        bigint seq "UNIQUE(match_id, seq)"
        int match_round
        int innings
        int over_number
        int ball_in_over
        int legal_ball_in_over
        text striker
        text non_striker
        text bowler
        int runs_bat
        int runs_extras
        int total_runs
        text extra_type
        boolean is_legal
        boolean is_wicket
        int score_runs
        int score_wickets
        int score_legal_balls
        text commentary
        text commentary_source "pending | ai | fallback"
        timestamptz created_at
    }
    PREDICTIONS {
        uuid id PK
        text match_id FK
        int match_round
        uuid user_id FK
        int innings
        int over_number
        text bucket "0-5 | 6-10 | 11+"
        int actual_runs
        text actual_bucket
        int points "10 | 3 | 0"
        boolean scored
    }
    CHAT_MESSAGES {
        uuid id PK
        text match_id FK
        uuid user_id FK
        text user_name
        text text
        text moderation_source "llm | local_fallback"
        timestamptz created_at
    }
```

### Key Constraints & Indexes
- `UNIQUE (LOWER(email))` on `users` prevents case-insensitive duplicate accounts.
- `UNIQUE (match_id, seq)` on `balls` guarantees monotonic, duplicate-free sequence ordering.
- `INDEX (match_id, match_round, innings, over_number)` on `balls` accelerates over totals, locking checks, and `factSheet` aggregation.
- `UNIQUE (match_id, match_round, user_id, innings, over_number)` on `predictions` guarantees one prediction per fan per over even under concurrent `POST` races.
- `INDEX (match_id, user_id)` on `predictions` and `INDEX (match_id, created_at DESC)` on `chat_messages`.

---

## 5. API Structure Summary

| Endpoint | Method | Auth | Contract Highlights |
|---|---|---|---|
| `/api/health` | `GET` | Public | `200 { "status": "ok" }` (`503` if DB unreachable) |
| `/api/auth/signup` | `POST` | Public | `{ email, password, name }` → `201 { token, user }` (forces `role: "fan"`) |
| `/api/auth/login` | `POST` | Public | `{ email, password }` → `200 { token, user }` (`401` on invalid) |
| `/api/matches` | `GET` | Public | `200 { matches: [...] }` including live `scoreboard` & `lastSeq` |
| `/api/matches/:id/balls?since=<seq>` | `GET` | Public | `200 { balls: [...] }` strictly `seq > since` ascending |
| `/ws?matchId=<id>&since=<seq>` | `WS` | Public | Streams `{ type: "ball", seq, ... }`, `commentary`, `chat`, `leaderboard` |
| `/api/matches/:id/predictions` | `POST` | Bearer | `{ innings, over, bucket }` → `201` or `409` (locked / duplicate) |
| `/api/matches/:id/predictions/me` | `GET` | Bearer | User's own prediction history |
| `/api/matches/:id/leaderboard` | `GET` | Public | `200 { matchId, leaderboard: [...] }` |
| `/api/matches/:id/chat` | `GET` / `POST` | Public / Bearer | `POST` enforces 5 msg/10s (`429`) and AI moderation (`422`) |
| `/api/matches/:id/ask` | `POST` | Public | `{ question }` → `200 { answer, status, grounded, source }` |
| `/api/matches/:id/simulate` | `POST` | Bearer + Admin | Advances match by 1 ball (`401` unauth, `403` non-admin) |

---

## 6. WebSocket Reconnection & Replay Mechanism *(Walkthrough Q1)*

```mermaid
sequenceDiagram
    participant C as WebSocket Client
    participant H as WsHub
    participant DB as PostgreSQL
    participant B as EventBus

    C->>H: Connect /ws?matchId=demo&since=40
    Note over H: Register socket in mode=REPLAYING BEFORE DB query
    H->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 40 ORDER BY seq ASC
    opt Live ball 43 commits mid-query
        B-->>H: publish(ball seq=43)
        Note over H: mode=REPLAYING -> buffer seq=43 (do not send yet)
    end
    DB-->>H: Returns [41, 42, 43]
    H-->>C: Send 41, 42, 43 (replayed=true, lastSentSeq=43)
    Note over H: Sort buffer, skip seq <= lastSentSeq (drops duplicate 43!)
    Note over H: Synchronously flip mode = LIVE (single-threaded JS)
    B-->>H: publish(ball seq=44)
    H-->>C: Send 44 (live, <10ms fan-out)
```

**Why this guarantees zero gaps and zero duplicates:**
1. **Commit-before-broadcast:** Ball rows are committed in PostgreSQL *before* publishing to `EventBus`.
2. **Register-before-query:** Live arrivals during the async DB replay query are captured in `replayBuffer`.
3. **High-water mark dedupe:** Both replay drain and live broadcast skip any delivery with `seq <= lastSentSeq`.
4. **Single-threaded atomic flip:** Because Node.js executes the drain + `mode = 'LIVE'` assignment without yielding (`await`), no live event can interleave out of order.
5. **Monotonic `seq` across demo loops:** Demo loops increment `match_round` instead of resetting `last_seq`, so reconnecting clients never collide with old rounds.

---

## 7. AI Grounding & Anti-Hallucination Architecture *(Walkthrough Q2)*

1. **Deterministic Source of Truth:** The LLM never owns scores, overs, predictions, user roles, or match state.
2. **Ask the Match — Four-Gate Pipeline:**
   - **Gate 1 (Scope & Injection Refusal):** Blocks prompt injections, future predictions (*"Who will win?"*), off-match trivia (*weather, IPL history*), and non-match players before any LLM call.
   - **Gate 2 (Empty-Data Check):** Returns `insufficient_data` when `totalBallsRecorded === 0`.
   - **Gate 3 (Grounded JSON Generation + Numeric Verification):** Feeds only the SQL-computed `FACT_SHEET` JSON to Gemini with strict `{ status, answer }` JSON schema, then checks every numeric token in the reply against `factSheet.allowedNumbers`.
   - **Gate 4 (Deterministic SQL Fallback):** If the LLM is down, times out, returns malformed JSON, or hallucinates an ungrounded number, the system serves an exact SQL-computed reply (or honest refusal).
3. **Non-Blocking Commentary:** Enqueued *after* DB commit and WS ball broadcast with a `0`-client quota guard, `maxInFlight: 2`, and event-consistency checks (rejects false wickets/boundaries/wides/no-balls).

---

## 8. Key Technical Trade-Offs

| Decision | Trade-Off Accepted | Why Chosen |
|---|---|---|
| Single-origin modular monolith | Single failure domain vs. microservices | Eliminates CORS/WSS mismatch, simplifies deploy, easy to explain |
| Native `ws` instead of Socket.IO | Manual reconnect/heartbeat code | Required raw `/ws?matchId=...&since=...` contract breaks Socket.IO framing |
| Render Free (Singapore) + 10-min `/api/health` ping | `0.1 CPU`, `512 MB RAM`, `15-min` idle spin-down (best-effort keep-alive) | Zero-cost, card-free hosting close to India/Supabase; verified `<1s` on 50-client WSS test (backup: **Hugging Face Spaces Docker**) |
| Supabase Postgres + hourly pruning | Retains latest `5000` historical balls | Provides 500 MB free relational storage and avoids tiny free-tier row caps (~10k rows exhausted in ~8 hrs at 1 ball/3s) |
| Moderation fail-to-deterministic-filter on LLM outage | Subtle harassment could slip through *during* an outage | Prevents third-party LLM downtime/429s from breaking normal fan chat |
| Token-set numeric verification in `AskMatchService` | Won't catch swapped real numbers (e.g. batter runs vs. wickets) | Fast, zero-extra-LLM-call check paired with strict prompt + SQL fallback |
| In-memory `EventBus` & rate limiter | Resets on container restart; single-instance only | Simple and fast for 1 Render Free instance; clean interfaces allow Redis drop-in |

---

## 9. What Breaks First at 100,000 Fans? *(Walkthrough Q3)*

At **100,000 concurrent fans** on a single Render Free instance (`0.1 CPU`, `512 MB RAM`), bottlenecks hit in this order:

1. **Single-Process WebSocket Connections & RAM / File Descriptors:** Each TLS WebSocket socket consumes kernel buffers + Node heap (~10–50 KB+), quickly hitting instance RAM (512 MB on Render Free) and CPU (`0.1` shared vCPU) during JSON fan-out of 100k `ws.send()` calls every 3 seconds.
2. **Reconnect Thundering Herd on PostgreSQL:** If a brief network blip drops 20k clients simultaneously, 20k `SELECT * FROM balls WHERE seq > $since` queries will saturate Postgres connections and CPU.
3. **In-Memory State Not Shared Across Instances:** Both `InMemoryEventBus` and `SlidingWindowRateLimiter` live inside one process, so adding a second web instance splits chat/ball broadcasts and multiplies rate limits.
4. **LLM Quota & Latency:** 100k fans generating chat/Ask queries would immediately exhaust free-tier Gemini RPM limits and saturate HTTP workers waiting 4–5s per call.

### Practical Upgrade Path
- **Horizontal WS Tier + Redis Pub/Sub:** Place multiple stateless WS nodes behind a load balancer and swap `InMemoryEventBus` for a Redis Pub/Sub adapter (`G1`) so every node fans out every ball.
- **Redis Ring Buffer for Hot Replay:** Cache the latest ~500 balls in Redis (`ZRANGEBYSCORE` / Streams) so 99% of reconnect replays avoid touching PostgreSQL completely, combined with client exponential backoff + jitter to flatten reconnect spikes.
- **Shared Rate Limiting & Caching:** Move rate limits to Redis atomic counters/Lua scripts, and cache `GET /api/matches` and `/leaderboard` (1–2s TTL) behind a CDN.
- **Dedicated Async AI Queue + Scaling Tier:** Queue chat moderation/Ask through bounded worker pools with stricter per-user/global budgets, paid tier quotas, and response caching for identical Ask questions (e.g., *"Who is the top scorer?"* cached until next `seq`).
- **Database Pooler + Read Replicas:** Use Transaction-mode PgBouncer and route read-heavy replay/Ask queries to read replicas.
