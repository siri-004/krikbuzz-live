import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GeminiLlmClient } from '../../src/ai/llmClient';

describe('GeminiLlmClient guards', () => {
  it('sends API key in x-goog-api-key header (never in URL) and parses candidate text', async () => {
    let seenUrl = '';
    let seenKeyHeader = '';

    const client = new GeminiLlmClient({
      apiKey: 'secret-test-key',
      fastModel: 'gemini-2.5-flash-lite',
      smartModel: 'gemini-2.5-flash',
      maxRpm: 10,
      fetchFn: async (input, init) => {
        seenUrl = String(input);
        const headers = init?.headers as Record<string, string>;
        seenKeyHeader = headers['x-goog-api-key'];
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"flagged": false}' }] } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      },
    });

    const out = await client.generateText({
      systemPrompt: 'sys',
      userPrompt: 'usr',
      tier: 'fast',
      timeoutMs: 2000,
      jsonMode: true,
    });

    assert.equal(out.text, '{"flagged": false}');
    assert.equal(seenUrl.includes('secret-test-key'), false);
    assert.equal(seenKeyHeader, 'secret-test-key');
  });

  it('opens circuit breaker after consecutive failures and recovers after cooldown', async () => {
    let nowMs = 1_000_000;
    let shouldFail = true;
    let fetchCalls = 0;

    const client = new GeminiLlmClient({
      apiKey: 'k',
      fastModel: 'fast',
      smartModel: 'smart',
      maxRpm: 30,
      circuitFailureThreshold: 2,
      circuitCooldownMs: 30_000,
      now: () => nowMs,
      fetchFn: async () => {
        fetchCalls += 1;
        if (shouldFail) return new Response('rate limit', { status: 429 });
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
          { status: 200 }
        );
      },
    });

    await assert.rejects(() =>
      client.generateText({ systemPrompt: 's', userPrompt: 'u', tier: 'fast', timeoutMs: 1000 })
    );
    await assert.rejects(() =>
      client.generateText({ systemPrompt: 's', userPrompt: 'u', tier: 'fast', timeoutMs: 1000 })
    );
    assert.equal(fetchCalls, 2);

    // Circuit is now OPEN -> rejects immediately without calling fetch!
    await assert.rejects(
      () => client.generateText({ systemPrompt: 's', userPrompt: 'u', tier: 'fast', timeoutMs: 1000 }),
      /circuit breaker is open/
    );
    assert.equal(fetchCalls, 2);

    // Advance past cooldown -> recovers.
    nowMs += 30_001;
    shouldFail = false;
    const recovered = await client.generateText({
      systemPrompt: 's',
      userPrompt: 'u',
      tier: 'fast',
      timeoutMs: 1000,
    });
    assert.equal(recovered.text, 'ok');
    assert.equal(fetchCalls, 3);
  });

  it('reserves RPM budget for high-priority calls when low-priority calls approach limit', async () => {
    const client = new GeminiLlmClient({
      apiKey: 'k',
      fastModel: 'fast',
      smartModel: 'smart',
      maxRpm: 5, // low priority capped at 5 - 3 = 2
      fetchFn: async () =>
        new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
          { status: 200 }
        ),
    });

    // 2 low-priority calls allowed
    await client.generateText({ systemPrompt: 's', userPrompt: 'u', tier: 'fast', timeoutMs: 1000, priority: 'low' });
    await client.generateText({ systemPrompt: 's', userPrompt: 'u', tier: 'fast', timeoutMs: 1000, priority: 'low' });

    // 3rd low-priority call denied to reserve budget
    await assert.rejects(
      () => client.generateText({ systemPrompt: 's', userPrompt: 'u', tier: 'fast', timeoutMs: 1000, priority: 'low' }),
      /RPM budget reached/
    );

    // High-priority call STILL succeeds!
    const high = await client.generateText({
      systemPrompt: 's',
      userPrompt: 'u',
      tier: 'fast',
      timeoutMs: 1000,
      priority: 'high',
    });
    assert.equal(high.text, 'ok');
  });
});
