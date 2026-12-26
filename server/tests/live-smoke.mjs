/**
 * Production Live-URL Contract Smoke Verifier (zero external dependencies).
 * Usage:
 *   node server/tests/live-smoke.mjs --url=https://<your-app>.herokuapp.com
 */
function parseUrlArg(argv) {
  for (const part of argv) {
    if (part.startsWith('--url=')) {
      return part.slice(6).replace(/\/+$/, '');
    }
  }
  return 'http://localhost:3001';
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function main() {
  const baseUrl = parseUrlArg(process.argv.slice(2));
  console.log(`[live-smoke] Verifying ${baseUrl}`);

  // 1. Health check
  const healthRes = await fetch(`${baseUrl}/api/health`);
  const health = await healthRes.json();
  assert(healthRes.status === 200 && health.status === 'ok', `GET /api/health returned ${healthRes.status} ${JSON.stringify(health)}`);
  console.log('[PASS] GET /api/health -> 200 { status: "ok" }');

  // 2. SPA HTML + static assets
  const homeRes = await fetch(`${baseUrl}/`);
  const html = await homeRes.text();
  assert(homeRes.status === 200 && html.includes('id="root"'), 'GET / did not return SPA index.html');
  console.log('[PASS] GET / -> 200 SPA served');

  // 3. Matches & demo match
  const matchesRes = await fetch(`${baseUrl}/api/matches`);
  const matches = await matchesRes.json();
  const demo = Array.isArray(matches.matches) ? matches.matches.find((m) => m.id === 'demo') : null;
  assert(matchesRes.status === 200 && demo, 'GET /api/matches missing demo match');
  console.log(`[PASS] GET /api/matches -> demo (${demo.scoreboard.runs}/${demo.scoreboard.wickets}, ${demo.scoreboard.overs} ov, lastSeq=${demo.lastSeq})`);

  // 4. Ball replay endpoint
  const since = Math.max(0, Number(demo.lastSeq ?? 0) - 5);
  const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=${since}`);
  const balls = await ballsRes.json();
  assert(ballsRes.status === 200 && Array.isArray(balls.balls), 'GET /api/matches/demo/balls invalid payload');
  for (let i = 1; i < balls.balls.length; i++) {
    assert(balls.balls[i].seq > balls.balls[i - 1].seq, 'Balls not strictly increasing by seq');
  }
  console.log(`[PASS] GET /api/matches/demo/balls?since=${since} -> ${balls.balls.length} ordered balls`);

  // 5. Leaderboard & Chat history
  const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
  const lb = await lbRes.json();
  assert(lbRes.status === 200 && Array.isArray(lb.leaderboard), 'GET /leaderboard invalid');
  console.log(`[PASS] GET /api/matches/demo/leaderboard -> ${lb.leaderboard.length} rows`);

  const chatRes = await fetch(`${baseUrl}/api/matches/demo/chat?limit=20`);
  const chat = await chatRes.json();
  assert(chatRes.status === 200 && Array.isArray(chat.messages), 'GET /chat invalid');
  console.log(`[PASS] GET /api/matches/demo/chat -> ${chat.messages.length} messages`);

  // 6. Protected endpoints reject unauthenticated callers (401)
  const simUnauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
  assert(simUnauth.status === 401, `POST /simulate without token expected 401, got ${simUnauth.status}`);
  const predUnauth = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ innings: 1, over: 9, bucket: '6-10' }),
  });
  assert(predUnauth.status === 401, `POST /predictions without token expected 401, got ${predUnauth.status}`);
  const chatUnauth = await fetch(`${baseUrl}/api/matches/demo/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Hello' }),
  });
  assert(chatUnauth.status === 401, `POST /chat without token expected 401, got ${chatUnauth.status}`);
  console.log('[PASS] Protected routes reject unauthenticated calls with 401');

  // 7. Ask the Match refusal + factual answer
  const refuseRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'Who will win this match?' }),
  });
  const refuse = await refuseRes.json();
  assert(refuseRes.status === 200 && refuse.status === 'unsupported', `Expected unsupported refusal, got ${JSON.stringify(refuse)}`);
  console.log(`[PASS] POST /api/matches/demo/ask (refusal) -> ${refuse.status}/${refuse.source}`);

  const askRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'Who is the top scorer?' }),
  });
  const ask = await askRes.json();
  assert(askRes.status === 200 && typeof ask.answer === 'string' && ask.answer.length > 0, `Ask invalid: ${JSON.stringify(ask)}`);
  console.log(`[PASS] POST /api/matches/demo/ask (top scorer) -> source=${ask.source} answer="${ask.answer}"`);

  console.log('[live-smoke] ALL CHECKS PASSED!');
}

main().catch((err) => {
  console.error('[live-smoke] FAILED:', err.message);
  process.exit(1);
});
