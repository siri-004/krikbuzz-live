import http from 'http';
import path from 'path';
import { checkDbHealth, closePool, createPool } from '../db/pool';
import { AskMatchService } from './ai/askMatch';
import { CommentaryWorker } from './ai/commentary';
import { PostgresFactSheetRepository } from './ai/factSheet';
import { DisabledLlmClient, GeminiLlmClient, LlmClient } from './ai/llmClient';
import { ChatModerator } from './ai/moderation';
import { createApp } from './app';
import { loadConfig } from './config';
import { BallService } from './core/ballService';
import { PostgresChatRepository } from './core/chatService';
import { InMemoryEventBus, toBallWsEvent } from './core/eventBus';
import { PredictionService } from './core/predictions';
import { BallSimulator } from './core/simulator';
import { WsHub } from './core/wsHub';
import { PostgresUserRepository } from './repositories/userRepository';

function createLlmClient(config: ReturnType<typeof loadConfig>): LlmClient {
  if (config.llmProvider === 'gemini' && config.geminiApiKey) {
    return new GeminiLlmClient({
      apiKey: config.geminiApiKey,
      fastModel: config.geminiModelFast,
      smartModel: config.geminiModelSmart,
      maxRpm: config.llmMaxRpm,
    });
  }
  console.warn(
    `[ai] No active API key for LLM_PROVIDER='${config.llmProvider}'; running with deterministic fallbacks.`
  );
  return new DisabledLlmClient();
}

function start(): void {
  const config = loadConfig();
  const pool = createPool(config);
  const userRepository = new PostgresUserRepository(pool);
  const predictionService = new PredictionService(pool);
  const chatRepository = new PostgresChatRepository(pool);
  const eventBus = new InMemoryEventBus();

  const llmClient = createLlmClient(config);
  const chatModerator = new ChatModerator(llmClient, config.llmModerationTimeoutMs);
  const factSheetRepository = new PostgresFactSheetRepository(pool);
  const askMatchService = new AskMatchService(
    factSheetRepository,
    llmClient,
    config.llmAskTimeoutMs
  );

  // Declared before ballService hook closure; initialized right after server/wsHub exist.
  let wsHub: WsHub | null = null;
  let commentaryWorker: CommentaryWorker | null = null;

  const ballService = new BallService(pool, {
    retentionLimit: config.ballRetentionLimit,
    onOverEnded: async (client, ctx) => {
      await predictionService.scoreOverPredictions(client, ctx);
    },
    onBallCommitted: (event) => {
      eventBus.publish(event.ball.matchId, toBallWsEvent(event));
      // Fire-and-forget async commentary: NEVER blocks ball persistence or WS broadcast.
      commentaryWorker?.enqueue(event.ball);
      if (event.overCompleted || event.inningsCompleted) {
        void predictionService
          .getLeaderboard(event.ball.matchId)
          .then((leaderboard) => {
            eventBus.publish(event.ball.matchId, {
              type: 'leaderboard',
              matchId: event.ball.matchId,
              leaderboard,
            });
          })
          .catch((err) => {
            console.error('[server] Failed to broadcast leaderboard update:', err);
          });
      }
    },
  });

  commentaryWorker = new CommentaryWorker(llmClient, ballService, eventBus, {
    timeoutMs: config.llmCommentaryTimeoutMs,
    maxInFlight: 2,
    getActiveClientCount: (matchId) => wsHub?.getActiveClientCount(matchId) ?? 0,
  });

  const clientDistPath = path.resolve(__dirname, '../../../client/dist');
  const app = createApp({
    userRepository,
    matchRepository: ballService,
    predictionRepository: predictionService,
    chatRepository,
    chatModerator,
    askMatchService,
    eventBus,
    checkHealth: () => checkDbHealth(pool),
    jwtSecret: config.jwtSecret,
    jwtExpiresIn: config.jwtExpiresIn,
    allowedOrigin: config.allowedOrigin,
    clientDistPath,
    enableHttpsUpgrade: config.nodeEnv === 'production',
  });

  const server = http.createServer(app);
  wsHub = new WsHub(server, eventBus, ballService);

  const simulator = config.simEnabled
    ? new BallSimulator(ballService, {
        matchId: config.demoMatchId,
        intervalMs: config.simIntervalMs,
        retentionLimit: config.ballRetentionLimit,
      })
    : null;

  server.listen(config.port, () => {
    console.log(`[server] Krikbuzz Live listening on port ${config.port} (${config.nodeEnv})`);
    console.log(
      `[ws] WebSocket hub mounted at /ws (active clients: ${wsHub?.getActiveClientCount() ?? 0})`
    );
    console.log(`[ai] LLM configured: ${llmClient.isConfigured} (provider: ${config.llmProvider})`);
    simulator?.start();
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down gracefully...`);
    simulator?.stop();
    commentaryWorker?.stop();

    const forceTimer = setTimeout(() => {
      console.error('[server] Graceful shutdown timed out, exiting forcefully.');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    void (async () => {
      try {
        await wsHub?.close();
        await eventBus.close();
      } catch (err) {
        console.error('[server] Error closing WebSocket hub:', err);
      }
      server.close(async () => {
        try {
          await closePool(pool);
          console.log('[server] Shutdown complete.');
          process.exit(0);
        } catch (err) {
          console.error('[server] Error closing database pool:', err);
          process.exit(1);
        }
      });
    })();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start();
