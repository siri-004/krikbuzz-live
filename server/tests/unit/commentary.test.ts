import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildFallbackCommentary,
  CommentaryStore,
  CommentaryWorker,
  isCommentaryConsistentWithBall,
} from '../../src/ai/commentary';
import { LlmClient } from '../../src/ai/llmClient';
import { CommentaryWsEvent, InMemoryEventBus } from '../../src/core/eventBus';
import { BallRecord } from '../../src/core/scoring';

function makeBall(overrides: Partial<BallRecord> = {}): BallRecord {
  return {
    id: 'b-1',
    matchId: 'demo',
    seq: 1,
    matchRound: 1,
    innings: 1,
    overNumber: 1,
    ballInOver: 1,
    legalBallInOver: 1,
    striker: 'Aarav Sharma',
    nonStriker: 'Rohan Mehta',
    bowler: 'Vikram Rao',
    runsBat: 0,
    runsExtras: 0,
    totalRuns: 0,
    extraType: 'none',
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    scoreRuns: 0,
    scoreWickets: 0,
    scoreLegalBalls: 1,
    overs: '0.1',
    runRate: 0,
    commentary: null,
    commentarySource: 'pending',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

class InMemoryCommentaryStore implements CommentaryStore {
  public readonly saved: Array<{
    matchId: string;
    seq: number;
    commentary: string;
    source: 'ai' | 'fallback';
  }> = [];

  async updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'ai' | 'fallback'
  ): Promise<boolean> {
    this.saved.push({ matchId, seq, commentary, source });
    return true;
  }
}

describe('Phase 6 commentary unit tests', () => {
  it('generates accurate deterministic fallback lines for every delivery type', () => {
    assert.match(buildFallbackCommentary(makeBall({ runsBat: 0 })), /Dot ball/i);
    assert.match(buildFallbackCommentary(makeBall({ runsBat: 1, totalRuns: 1, scoreRuns: 1 })), /1 run/i);
    assert.match(buildFallbackCommentary(makeBall({ runsBat: 4, totalRuns: 4, scoreRuns: 4 })), /FOUR!/);
    assert.match(buildFallbackCommentary(makeBall({ runsBat: 6, totalRuns: 6, scoreRuns: 6 })), /SIX!/);
    assert.match(
      buildFallbackCommentary(makeBall({ extraType: 'wide', runsExtras: 1, totalRuns: 1, isLegal: false, legalBallInOver: 0 })),
      /wide/i
    );
    assert.match(
      buildFallbackCommentary(makeBall({ extraType: 'noball', runsExtras: 1, runsBat: 2, totalRuns: 3, isLegal: false, legalBallInOver: 0 })),
      /no-ball/i
    );
    assert.match(
      buildFallbackCommentary(makeBall({ extraType: 'legbye', runsExtras: 2, totalRuns: 2 })),
      /2 leg-byes/i
    );
    assert.match(
      buildFallbackCommentary(makeBall({ isWicket: true, wicketType: 'bowled', dismissedBatter: 'Aarav Sharma', scoreWickets: 1 })),
      /WICKET!.*bowled/i
    );
  });

  it('rejects inconsistent commentary claiming false wickets, boundaries, or extras', () => {
    const dot = makeBall({ runsBat: 0, totalRuns: 0, isWicket: false, extraType: 'none' });
    assert.equal(isCommentaryConsistentWithBall('WICKET! Clean bowled off middle stump!', dot), false);
    assert.equal(isCommentaryConsistentWithBall('Smashed for six over the ropes!', dot), false);
    assert.equal(isCommentaryConsistentWithBall('Oh no, a wide ball down leg side.', dot), false);
    assert.equal(isCommentaryConsistentWithBall('Tight dot ball from Vikram Rao to Aarav Sharma.', dot), true);

    const four = makeBall({ runsBat: 4, totalRuns: 4, scoreRuns: 4 });
    assert.equal(isCommentaryConsistentWithBall('FOUR! Crisp drive through the gap for four.', four), true);
    assert.equal(isCommentaryConsistentWithBall('Maximum! Sent over the ropes for six!', four), false);
  });

  it('skips external LLM calls when 0 WebSocket clients are connected (quota guard)', async () => {
    let llmCalls = 0;
    const llm: LlmClient = {
      isConfigured: true,
      async generateText() {
        llmCalls += 1;
        return { text: 'Live commentary line from AI.', provider: 'gemini', model: 'fake' };
      },
    };
    const store = new InMemoryCommentaryStore();
    const bus = new InMemoryEventBus();
    const events: CommentaryWsEvent[] = [];
    bus.subscribe('demo', (e) => {
      if (e.type === 'commentary') events.push(e);
    });

    const worker = new CommentaryWorker(llm, store, bus, {
      getActiveClientCount: () => 0,
    });
    worker.enqueue(makeBall({ seq: 5, runsBat: 4, totalRuns: 4, scoreRuns: 4 }));
    await worker.drain();

    assert.equal(llmCalls, 0);
    assert.equal(store.saved.length, 1);
    assert.equal(store.saved[0].source, 'fallback');
    assert.equal(events[0].source, 'fallback');
  });

  it('uses LLM commentary when viewers are connected and falls back on hallucinations or errors', async () => {
    const responses = [
      'Aarav Sharma drives Vikram Rao firmly for four runs.',
      'WICKET! Dismissed clean bowled!', // Hallucinated on non-wicket ball!
      new Error('Simulated Gemini timeout'),
    ];
    let idx = 0;
    const llm: LlmClient = {
      isConfigured: true,
      async generateText() {
        const next = responses[idx++];
        if (next instanceof Error) throw next;
        return { text: next, provider: 'gemini', model: 'fake' };
      },
    };

    const store = new InMemoryCommentaryStore();
    const bus = new InMemoryEventBus();
    const worker = new CommentaryWorker(llm, store, bus, {
      getActiveClientCount: () => 3,
    });

    worker.enqueue(makeBall({ seq: 1, runsBat: 4, totalRuns: 4, scoreRuns: 4 }));
    await worker.drain();
    worker.enqueue(makeBall({ seq: 2, runsBat: 1, totalRuns: 1, scoreRuns: 5 }));
    await worker.drain();
    worker.enqueue(makeBall({ seq: 3, runsBat: 0, totalRuns: 0, scoreRuns: 5 }));
    await worker.drain();

    assert.equal(store.saved[0].source, 'ai');
    assert.equal(store.saved[0].commentary, 'Aarav Sharma drives Vikram Rao firmly for four runs.');
    assert.equal(store.saved[1].source, 'fallback');
    assert.equal(store.saved[2].source, 'fallback');
  });

  it('enforces maxInFlight concurrency cap without throwing or dropping balls', async () => {
    let current = 0;
    let maxObserved = 0;
    const llm: LlmClient = {
      isConfigured: true,
      async generateText() {
        current += 1;
        maxObserved = Math.max(maxObserved, current);
        await new Promise((r) => setTimeout(r, 30));
        current -= 1;
        return { text: 'Neat single rotated off the pads.', provider: 'gemini', model: 'fake' };
      },
    };

    const store = new InMemoryCommentaryStore();
    const bus = new InMemoryEventBus();
    const worker = new CommentaryWorker(llm, store, bus, {
      maxInFlight: 2,
      getActiveClientCount: () => 10,
    });

    for (let seq = 1; seq <= 5; seq++) {
      worker.enqueue(makeBall({ seq, runsBat: 1, totalRuns: 1, scoreRuns: seq }));
    }
    await worker.drain();

    assert.ok(maxObserved <= 2, `Expected maxInFlight <= 2, got ${maxObserved}`);
    assert.equal(store.saved.length, 5);
    assert.equal(store.saved.filter((s) => s.source === 'ai').length, 2);
    assert.equal(store.saved.filter((s) => s.source === 'fallback').length, 3);
  });
});
