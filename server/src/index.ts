import http from 'http';
import path from 'path';
import { checkDbHealth, closePool, createPool } from '../db/pool';
import { createApp } from './app';
import { loadConfig } from './config';
import { BallService } from './core/ballService';
import { BallSimulator } from './core/simulator';
import { PostgresUserRepository } from './repositories/userRepository';

function start(): void {
  const config = loadConfig();
  const pool = createPool(config);
  const userRepository = new PostgresUserRepository(pool);
  const ballService = new BallService(pool, {
    retentionLimit: config.ballRetentionLimit,
  });

  const clientDistPath = path.resolve(__dirname, '../../../client/dist');
  const app = createApp({
    userRepository,
    matchRepository: ballService,
    checkHealth: () => checkDbHealth(pool),
    jwtSecret: config.jwtSecret,
    jwtExpiresIn: config.jwtExpiresIn,
    allowedOrigin: config.allowedOrigin,
    clientDistPath,
  });

  const simulator = config.simEnabled
    ? new BallSimulator(ballService, {
        matchId: config.demoMatchId,
        intervalMs: config.simIntervalMs,
        retentionLimit: config.ballRetentionLimit,
      })
    : null;

  const server = http.createServer(app);
  server.listen(config.port, () => {
    console.log(`[server] Krikbuzz Live listening on port ${config.port} (${config.nodeEnv})`);
    simulator?.start();
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down gracefully...`);
    simulator?.stop();

    const forceTimer = setTimeout(() => {
      console.error('[server] Graceful shutdown timed out, exiting forcefully.');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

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
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start();
