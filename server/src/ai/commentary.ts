import { EventBus } from '../core/eventBus';
import { BallRecord } from '../core/scoring';
import { LlmClient } from './llmClient';

export interface CommentaryStore {
  updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'ai' | 'fallback'
  ): Promise<boolean>;
}

export interface CommentaryWorkerOptions {
  timeoutMs?: number;
  maxInFlight?: number;
  getActiveClientCount?: (matchId: string) => number;
}

export function buildFallbackCommentary(ball: BallRecord): string {
  const overLabel = `${ball.overNumber - 1}.${
    ball.isLegal ? ball.legalBallInOver : `${ball.legalBallInOver}*`
  }`;
  const score = `${ball.scoreRuns}/${ball.scoreWickets} (${ball.overs} ov)`;

  if (ball.isWicket) {
    const method = ball.wicketType ? ball.wicketType.replace('_', ' ') : 'out';
    const batter = ball.dismissedBatter ?? ball.striker;
    return `WICKET! ${batter} is out (${method}) off ${ball.bowler}. Score moves to ${score}.`;
  }

  if (ball.extraType === 'wide') {
    const extraText = ball.runsExtras === 1 ? '1 wide' : `${ball.runsExtras} wides`;
    return `${overLabel} ${ball.bowler} to ${ball.striker}: ${extraText}, extra run conceded. ${score}.`;
  }

  if (ball.extraType === 'noball') {
    const batNote = ball.runsBat > 0 ? ` and ${ball.runsBat} off the bat` : '';
    return `${overLabel} ${ball.bowler} to ${ball.striker}: no-ball (${ball.runsExtras} extra${batNote}). ${score}.`;
  }

  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    const label = ball.extraType === 'bye' ? 'bye' : 'leg-bye';
    const plural = ball.runsExtras === 1 ? '' : 's';
    return `${overLabel} ${ball.bowler} to ${ball.striker}: ${ball.runsExtras} ${label}${plural}. ${score}.`;
  }

  if (ball.runsBat === 6) {
    return `${overLabel} SIX! ${ball.striker} launches ${ball.bowler} over the ropes! ${score}.`;
  }
  if (ball.runsBat === 4) {
    return `${overLabel} FOUR! ${ball.striker} finds the boundary off ${ball.bowler}. ${score}.`;
  }
  if (ball.runsBat === 0) {
    return `${overLabel} Dot ball from ${ball.bowler} to ${ball.striker}. ${score}.`;
  }

  const runWord = ball.runsBat === 1 ? 'run' : 'runs';
  return `${overLabel} ${ball.striker} takes ${ball.runsBat} ${runWord} off ${ball.bowler}. ${score}.`;
}

function sanitizeCommentary(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Lightweight grounding guard ensuring single-ball commentary does not invent
 * major events (wickets, boundaries, extras) that disagree with the ball record.
 */
export function isCommentaryConsistentWithBall(text: string, ball: BallRecord): boolean {
  if (!text || text.length < 8 || text.length > 220) {
    return false;
  }

  const lower = text.toLowerCase();

  // Reject hallucinated wickets on non-wicket deliveries.
  if (!ball.isWicket) {
    const falseWicket =
      /\b(wicket!|out!|clean bowled|dismissed|takes the wicket|lost (?:a|their) wicket|stumped out|caught behind|run out!|lbw!)\b/i;
    if (falseWicket.test(lower)) return false;
  }

  // Reject hallucinated boundaries when total runs on the delivery < 4.
  if (ball.totalRuns < 4) {
    const falseBoundary = /\b(four!|for four|six!|for six|maximum|boundary!|over the ropes)\b/i;
    if (falseBoundary.test(lower)) return false;
  }

  // Reject claiming six when runsBat < 6 and extra didn't add to 6+.
  if (ball.runsBat < 6 && ball.totalRuns < 6) {
    if (/\b(six!|for six|maximum|over the ropes)\b/i.test(lower)) return false;
  }

  // Reject claiming a wide or no-ball on a legal delivery.
  if (ball.extraType !== 'wide' && /\bwide ball\b/i.test(lower)) return false;
  if (ball.extraType !== 'noball' && /\bno-?ball\b/i.test(lower)) return false;

  return true;
}

/**
 * Non-blocking asynchronous worker that generates one-line AI commentary after
 * each delivery is already committed and broadcast to WebSocket clients.
 *
 * Safety properties:
 * - enqueue() returns immediately (never blocks simulator or BallService).
 * - Quota guard: when 0 WS clients are connected, skips external LLM calls.
 * - Concurrency cap prevents LLM call pile-ups during rapid admin simulations.
 * - Always persists an honest 'ai' or 'fallback' source label.
 */
export class CommentaryWorker {
  private readonly timeoutMs: number;
  private readonly maxInFlight: number;
  private readonly getActiveClientCount: (matchId: string) => number;
  private inFlight = 0;
  private stopped = false;
  private readonly pendingJobs = new Set<Promise<void>>();

  constructor(
    private readonly llmClient: LlmClient,
    private readonly store: CommentaryStore,
    private readonly eventBus: EventBus,
    options: CommentaryWorkerOptions = {}
  ) {
    this.timeoutMs = options.timeoutMs ?? 2500;
    this.maxInFlight = Math.max(1, options.maxInFlight ?? 2);
    this.getActiveClientCount = options.getActiveClientCount ?? (() => 1);
  }

  public enqueue(ball: BallRecord): void {
    if (this.stopped) return;
    const job = this.processBall(ball)
      .catch((err) => {
        console.error(
          `[commentary] Unhandled error for ${ball.matchId}#${ball.seq}:`,
          err instanceof Error ? err.message : err
        );
      })
      .finally(() => {
        this.pendingJobs.delete(job);
      });
    this.pendingJobs.add(job);
  }

  public stop(): void {
    this.stopped = true;
  }

  public async drain(): Promise<void> {
    await Promise.allSettled(Array.from(this.pendingJobs));
  }

  private async processBall(ball: BallRecord): Promise<void> {
    const fallback = buildFallbackCommentary(ball);
    let commentary = fallback;
    let source: 'ai' | 'fallback' = 'fallback';

    const activeClients = this.getActiveClientCount(ball.matchId);
    const canCallLlm =
      !this.stopped &&
      this.llmClient.isConfigured &&
      activeClients > 0 &&
      this.inFlight < this.maxInFlight;

    if (canCallLlm) {
      this.inFlight += 1;
      try {
        const ballPayload = {
          innings: ball.innings,
          over: ball.overNumber,
          ballInOver: ball.ballInOver,
          legalBallInOver: ball.legalBallInOver,
          striker: ball.striker,
          bowler: ball.bowler,
          runsBat: ball.runsBat,
          runsExtras: ball.runsExtras,
          totalRuns: ball.totalRuns,
          extraType: ball.extraType,
          isLegal: ball.isLegal,
          isWicket: ball.isWicket,
          wicketType: ball.wicketType,
          dismissedBatter: ball.dismissedBatter,
          scoreAfterBall: `${ball.scoreRuns}/${ball.scoreWickets}`,
          oversAfterBall: ball.overs,
        };

        const result = await this.llmClient.generateText({
          tier: 'fast',
          priority: 'low', // Reserve RPM budget for chat moderation & Ask the Match.
          timeoutMs: this.timeoutMs,
          maxOutputTokens: 80,
          systemPrompt: [
            'You are a concise live cricket commentator for Krikbuzz Live.',
            'Write EXACTLY ONE energetic, factual sentence under 22 words describing the single delivery provided.',
            'Use ONLY facts present in the JSON payload.',
            'Do NOT invent ball speeds, shot types, field positions, partnerships, records, crowds, or history.',
            'Output plain text only with no quotes or markdown.',
          ].join(' '),
          userPrompt: `Ball data:\n${JSON.stringify(ballPayload)}`,
        });

        const candidate = sanitizeCommentary(result.text);
        if (isCommentaryConsistentWithBall(candidate, ball)) {
          commentary = candidate;
          source = 'ai';
        } else {
          console.warn(
            `[commentary] Rejected inconsistent LLM commentary for ${ball.matchId}#${ball.seq}; using fallback.`
          );
        }
      } catch (err) {
        console.warn(
          `[commentary] LLM commentary unavailable for ${ball.matchId}#${ball.seq}, using fallback:`,
          err instanceof Error ? err.message : err
        );
      } finally {
        this.inFlight = Math.max(0, this.inFlight - 1);
      }
    }

    const updated = await this.store.updateBallCommentary(
      ball.matchId,
      ball.seq,
      commentary,
      source
    );

    if (updated) {
      this.eventBus.publish(ball.matchId, {
        type: 'commentary',
        matchId: ball.matchId,
        seq: ball.seq,
        commentary,
        source,
      });
    }
  }
}
