import fs from 'fs';
import path from 'path';
import cors from 'cors';
import express, { Express, Router } from 'express';
import helmet from 'helmet';
import { MatchRepository } from './core/ballService';
import { PredictionRepository } from './core/predictions';
import { createAuthMiddleware } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { toPublicUser, UserRepository } from './repositories/userRepository';
import { createAuthRouter } from './routes/auth';
import { createHealthRouter } from './routes/health';
import { createMatchesRouter } from './routes/matches';
import { createPredictionsRouter } from './routes/predictions';

export interface CreateAppDeps {
  userRepository: UserRepository;
  matchRepository?: MatchRepository;
  predictionRepository?: PredictionRepository;
  checkHealth: () => Promise<boolean>;
  jwtSecret: string;
  jwtExpiresIn: string;
  allowedOrigin?: string;
  clientDistPath?: string;
  /** Optional hook used by tests or later phases to attach additional /api routers. */
  mountAdditionalApiRoutes?: (
    apiRouter: Router,
    auth: ReturnType<typeof createAuthMiddleware>
  ) => void;
}

export function createApp(deps: CreateAppDeps): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());

  if (deps.allowedOrigin) {
    const origins = deps.allowedOrigin
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (origins.length > 0) {
      app.use(cors({ origin: origins }));
    }
  }

  app.use(express.json({ limit: '64kb' }));

  const auth = createAuthMiddleware(deps.jwtSecret, async (id) => {
    const record = await deps.userRepository.findById(id);
    return record ? toPublicUser(record) : null;
  });

  const apiRouter = Router();
  apiRouter.use(createHealthRouter(deps.checkHealth));
  apiRouter.use('/auth', createAuthRouter({
    userRepository: deps.userRepository,
    jwtSecret: deps.jwtSecret,
    jwtExpiresIn: deps.jwtExpiresIn,
  }));

  if (deps.matchRepository) {
    apiRouter.use('/matches', createMatchesRouter(deps.matchRepository, auth));
  }

  if (deps.predictionRepository) {
    apiRouter.use('/matches', createPredictionsRouter(deps.predictionRepository, auth));
  }

  if (deps.mountAdditionalApiRoutes) {
    deps.mountAdditionalApiRoutes(apiRouter, auth);
  }

  app.use('/api', apiRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  const distPath = deps.clientDistPath ?? path.resolve(process.cwd(), '../client/dist');
  const indexHtmlPath = path.join(distPath, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  }

  app.use(errorHandler);
  return app;
}
