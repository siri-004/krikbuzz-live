import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LlmClient, LlmGenerateResult } from '../../src/ai/llmClient';
import { ChatModerator, runDeterministicModeration } from '../../src/ai/moderation';

class FakeLlmClient implements LlmClient {
  public readonly isConfigured = true;
  public calls = 0;

  constructor(private readonly impl: () => Promise<LlmGenerateResult>) {}

  async generateText(): Promise<LlmGenerateResult> {
    this.calls += 1;
    return this.impl();
  }
}

describe('Chat moderation', () => {
  it('blocks explicit abuse, obfuscation, Hinglish slurs, threats, and spam links deterministically', () => {
    assert.equal(runDeterministicModeration('What the fuck').blocked, true);
    assert.equal(runDeterministicModeration('You are a f*ck1ng loser fan').blocked, true);
    assert.equal(runDeterministicModeration('go die right now').blocked, true);
    assert.equal(runDeterministicModeration('kya chutiya bowling').blocked, true);
    assert.equal(runDeterministicModeration('free prize https://spam.example').blocked, true);
  });

  it('allows normal cricket banter', () => {
    assert.equal(runDeterministicModeration('What a fantastic shot!').blocked, false);
    assert.equal(runDeterministicModeration('Classic cover drive for four!').blocked, false);
    assert.equal(runDeterministicModeration('Oh no, tough drop at deep square leg').blocked, false);
  });

  it('uses LLM to catch subtle harassment and returns source="llm"', async () => {
    const llm = new FakeLlmClient(async () => ({
      text: '{"flagged": true, "category": "harassment", "reason": "Targeted personal attack"}',
      provider: 'gemini',
      model: 'fake',
    }));
    const moderator = new ChatModerator(llm);

    const res = await moderator.moderate('You do not belong anywhere near this sport, get out of our country');
    assert.equal(res.allowed, false);
    assert.equal(res.source, 'llm');
    assert.equal(res.reason, 'Targeted personal attack');
    assert.equal(llm.calls, 1);
  });

  it('skips LLM call when deterministic filter already catches abuse', async () => {
    const llm = new FakeLlmClient(async () => ({
      text: '{"flagged": false}',
      provider: 'gemini',
      model: 'fake',
    }));
    const moderator = new ChatModerator(llm);

    const res = await moderator.moderate('absolute bullshit');
    assert.equal(res.allowed, false);
    assert.equal(res.source, 'local_fallback');
    assert.equal(llm.calls, 0);
  });

  it('falls back honestly to local_fallback when LLM errors or returns malformed JSON', async () => {
    const failingLlm = new FakeLlmClient(async () => {
      throw new Error('Gemini HTTP 429');
    });
    const mod1 = new ChatModerator(failingLlm);
    const res1 = await mod1.moderate('Great bowling spell!');
    assert.equal(res1.allowed, true);
    assert.equal(res1.source, 'local_fallback');

    const badJsonLlm = new FakeLlmClient(async () => ({
      text: 'not-valid-json',
      provider: 'gemini',
      model: 'fake',
    }));
    const mod2 = new ChatModerator(badJsonLlm);
    const res2 = await mod2.moderate('Nice six!');
    assert.equal(res2.allowed, true);
    assert.equal(res2.source, 'local_fallback');
  });
});
