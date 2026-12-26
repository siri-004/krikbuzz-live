/**
 * 50-Client Realtime WebSocket Load & Reconnect Replay Verifier.
 * Usage:
 *   node server/tests/ws-load-test.mjs --url=http://localhost:3001 --matchId=demo --clients=50 --balls=4 --reconnect=10
 * Works against both local (http:// -> ws://) and deployed production (https:// -> wss://) URLs!
 */
import WebSocket from 'ws';

function parseArgs(argv) {
  const args = {
    url: 'http://localhost:3001',
    matchId: 'demo',
    clients: 50,
    balls: 4,
    reconnect: 10,
    reconnectWaitBalls: 2,
    timeoutMs: 60_000,
  };
  for (const part of argv) {
    if (!part.startsWith('--')) continue;
    const [key, rawVal] = part.slice(2).split('=');
    if (key in args && rawVal !== undefined) {
      args[key] = ['url', 'matchId'].includes(key) ? rawVal : Number(rawVal);
    }
  }
  return args;
}

function toWsBase(httpUrl) {
  const u = new URL(httpUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  return u.origin;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

function isStrictlyIncreasingConsecutive(seqs) {
  if (seqs.length === 0) return true;
  for (let i = 1; i < seqs.length; i++) {
    if (seqs[i] !== seqs[i - 1] + 1) return false;
  }
  return true;
}

async function openWsClient(wsUrl, onBall) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          onBall(msg);
        }
      } catch {
        // ignore non-JSON
      }
    });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

async function waitUntil(predicate, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const wsBase = toWsBase(args.url);

  // Fetch current lastSeq so we start cleanly from the live tip.
  const matchesRes = await fetch(`${args.url}/api/matches`);
  if (!matchesRes.ok) throw new Error(`GET /api/matches failed: ${matchesRes.status}`);
  const { matches } = await matchesRes.json();
  const match = matches.find((m) => m.id === args.matchId);
  if (!match) throw new Error(`Match '${args.matchId}' not found`);
  const startSeq = Number(match.lastSeq ?? 0);

  console.log(
    `[ws-load] Target=${wsBase}/ws matchId=${args.matchId} startSeq=${startSeq} clients=${args.clients} liveBalls=${args.balls}`
  );

  const states = [];
  const allLatencies = [];

  for (let i = 0; i < args.clients; i++) {
    const st = { id: i, seqs: [], ws: null };
    st.ws = await openWsClient(
      `${wsBase}/ws?matchId=${encodeURIComponent(args.matchId)}&since=${startSeq}`,
      (msg) => {
        st.seqs.push(msg.seq);
        if (!msg.replayed && typeof msg.serverSentAt === 'number') {
          allLatencies.push(Date.now() - msg.serverSentAt);
        }
      }
    );
    states.push(st);
  }

  console.log(`[ws-load] Connected ${states.length} simultaneous WebSocket clients.`);

  // Phase 1: Wait until all clients receive at least `balls` live deliveries.
  const firstTargetSeq = startSeq + args.balls;
  await waitUntil(
    () => states.every((st) => st.seqs.length >= args.balls),
    args.timeoutMs,
    `all ${args.clients} clients to receive ${args.balls} balls`
  );

  const steadyClients = states.slice(args.reconnect);
  const dropClients = states.slice(0, args.reconnect);

  // Record each dropped client's lastSeq and close them.
  const dropMeta = [];
  for (const st of dropClients) {
    const lastSeq = st.seqs[st.seqs.length - 1];
    dropMeta.push({ id: st.id, lastSeq });
    await new Promise((resolve) => {
      st.ws.once('close', () => resolve());
      st.ws.close();
    });
  }
  const minDropSeq = Math.min(...dropMeta.map((d) => d.lastSeq));
  console.log(
    `[ws-load] Disconnected ${dropClients.length} clients (min lastSeq=${minDropSeq}). Waiting for ${args.reconnectWaitBalls} missed balls...`
  );

  // Wait for steady clients to receive additional missed balls.
  await waitUntil(
    () => steadyClients.every((st) => (st.seqs[st.seqs.length - 1] ?? 0) >= minDropSeq + args.reconnectWaitBalls),
    args.timeoutMs,
    `steady clients to advance by ${args.reconnectWaitBalls} balls`
  );

  // Reconnect dropped clients with their exact lastSeq.
  const reconnectedStates = [];
  for (const meta of dropMeta) {
    const rst = { id: meta.id, since: meta.lastSeq, seqs: [], replayedCount: 0, liveAfterReplay: false, ws: null };
    rst.ws = await openWsClient(
      `${wsBase}/ws?matchId=${encodeURIComponent(args.matchId)}&since=${meta.lastSeq}`,
      (msg) => {
        rst.seqs.push(msg.seq);
        if (msg.replayed) {
          if (rst.liveAfterReplay) {
            throw new Error(`Client ${meta.id} received REPLAYED ball ${msg.seq} AFTER a live ball!`);
          }
          rst.replayedCount += 1;
        } else {
          rst.liveAfterReplay = true;
          if (typeof msg.serverSentAt === 'number') {
            allLatencies.push(Date.now() - msg.serverSentAt);
          }
        }
      }
    );
    reconnectedStates.push(rst);
  }

  // Wait for one more live ball across both steady and reconnected clients.
  const maxSteadyNow = Math.max(...steadyClients.map((s) => s.seqs[s.seqs.length - 1] ?? 0));
  const finalTarget = maxSteadyNow + 1;
  await waitUntil(
    () =>
      steadyClients.every((s) => (s.seqs[s.seqs.length - 1] ?? 0) >= finalTarget) &&
      reconnectedStates.every((s) => (s.seqs[s.seqs.length - 1] ?? 0) >= finalTarget),
    args.timeoutMs,
    `all clients to reach seq >= ${finalTarget}`
  );

  // Verify invariants.
  let failures = 0;
  for (const s of steadyClients) {
    if (!isStrictlyIncreasingConsecutive(s.seqs)) {
      console.error(`[FAIL] Steady client ${s.id} had gap/dup: ${s.seqs.join(',')}`);
      failures += 1;
    }
  }
  for (const r of reconnectedStates) {
    const firstExpected = r.since + 1;
    if (r.seqs[0] !== firstExpected || !isStrictlyIncreasingConsecutive(r.seqs) || r.replayedCount === 0) {
      console.error(
        `[FAIL] Reconnected client ${r.id} (since=${r.since}, replayed=${r.replayedCount}): ${r.seqs.join(',')}`
      );
      failures += 1;
    }
  }

  allLatencies.sort((a, b) => a - b);
  const p50 = percentile(allLatencies, 50);
  const p95 = percentile(allLatencies, 95);
  const max = allLatencies.length ? allLatencies[allLatencies.length - 1] : 0;

  console.log(`[ws-load] Latency (ms): samples=${allLatencies.length} p50=${p50} p95=${p95} max=${max}`);
  console.log(`[ws-load] First target seq=${firstTargetSeq}, final target seq=${finalTarget}`);

  // Close all sockets cleanly.
  for (const s of steadyClients) s.ws.close();
  for (const r of reconnectedStates) r.ws.close();

  if (max >= 1000) {
    console.error(`[FAIL] Max delivery latency ${max}ms exceeded 1000ms SLA!`);
    failures += 1;
  }

  if (failures > 0) {
    console.error(`[ws-load] FAILED with ${failures} violation(s).`);
    process.exit(1);
  }

  console.log('[ws-load] PASS: 50/50 clients received every ball <1s with exact reconnect replay!');
}

main().catch((err) => {
  console.error('[ws-load] ERROR:', err);
  process.exit(1);
});
