import { BallService } from './ballService';

export interface SimulatorOptions {
  matchId: string;
  intervalMs: number;
  retentionLimit: number;
  pruneIntervalMs?: number;
}

export class BallSimulator {
  private timer: NodeJS.Timeout | null = null;
  private pruneTimer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight = false;
  private consecutiveErrors = 0;

  constructor(
    private readonly ballService: BallService,
    private readonly options: SimulatorOptions
  ) {}

  public start(): void {
    if (this.running) return;
    this.running = true;
    const intervalMs = Math.min(Math.max(250, this.options.intervalMs), 3000);
    console.log(
      `[simulator] Started for match '${this.options.matchId}' (interval=${intervalMs}ms)`
    );

    // Kick off first tick shortly after startup, using sequential setTimeout so ticks never overlap.
    this.scheduleNext(intervalMs, intervalMs);

    const pruneEvery = this.options.pruneIntervalMs ?? 60 * 60 * 1000;
    this.pruneTimer = setInterval(async () => {
      try {
        const deleted = await this.ballService.pruneOldBalls(
          this.options.matchId,
          this.options.retentionLimit
        );
        if (deleted > 0) {
          console.log(
            `[simulator] Pruned ${deleted} old historical balls for '${this.options.matchId}'.`
          );
        }
      } catch (err) {
        console.error(
          '[simulator] Retention cleanup failed:',
          err instanceof Error ? err.message : err
        );
      }
    }, pruneEvery);
    this.pruneTimer.unref();
  }

  public stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    console.log(`[simulator] Stopped for match '${this.options.matchId}'.`);
  }

  private scheduleNext(delayMs: number, baseIntervalMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      void this.tick(baseIntervalMs);
    }, delayMs);
    this.timer.unref();
  }

  private async tick(baseIntervalMs: number): Promise<void> {
    if (!this.running || this.inFlight) return;
    this.inFlight = true;
    const startedAt = Date.now();

    try {
      await this.ballService.simulateNextBall(this.options.matchId);
      this.consecutiveErrors = 0;
      const elapsed = Date.now() - startedAt;
      const nextDelay = Math.max(100, baseIntervalMs - elapsed);
      this.scheduleNext(nextDelay, baseIntervalMs);
    } catch (err) {
      this.consecutiveErrors += 1;
      console.error(
        `[simulator] Tick error (#${this.consecutiveErrors}):`,
        err instanceof Error ? err.message : err
      );
      const backoffMs = Math.min(15_000, baseIntervalMs * Math.min(5, this.consecutiveErrors));
      this.scheduleNext(backoffMs, baseIntervalMs);
    } finally {
      this.inFlight = false;
    }
  }
}
