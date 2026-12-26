import fs from 'fs';
import path from 'path';
import cors from 'cors';
import express, { Express, Router } from 'express';
import helmet from 'helmet';
import { AskMatchService } from './ai/askMatch';
import { ChatModerator } from './ai/moderation';
import { MatchRepository } from './core/ballService';
import { ChatRepository } from './core/chatService';
import { EventBus } from './core/eventBus';
import { PredictionRepository } from './core/predictions';
import { createAuthMiddleware } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { toPublicUser, UserRepository } from './repositories/userRepository';
import { createAskRouter } from './routes/ask';
import { createAuthRouter } from './routes/auth';
import { createChatRouter } from './routes/chat';
import { createHealthRouter } from './routes/health';
import { createMatchesRouter } from './routes/matches';
import { createPredictionsRouter } from './routes/predictions';

export interface CreateAppDeps {
  userRepository: UserRepository;
  matchRepository?: MatchRepository;
  predictionRepository?: PredictionRepository;
  chatRepository?: ChatRepository;
  chatModerator?: ChatModerator;
  askMatchService?: AskMatchService;
  eventBus?: EventBus;
  checkHealth: () => Promise<boolean>;
  jwtSecret: string;
  jwtExpiresIn: string;
  allowedOrigin?: string;
  clientDistPath?: string;
  enableHttpsUpgrade?: boolean;
  /** Optional hook used by tests or later phases to attach additional /api routers. */
  mountAdditionalApiRoutes?: (
    apiRouter: Router,
    auth: ReturnType<typeof createAuthMiddleware>
  ) => void;
}

export function createApp(deps: CreateAppDeps): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          imgSrc: ["'self'", 'data:'],
          upgradeInsecureRequests: deps.enableHttpsUpgrade ? [] : null,
        },
      },
    })
  );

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

  if (deps.chatRepository && deps.chatModerator && deps.eventBus) {
    apiRouter.use(
      '/matches',
      createChatRouter({
        chatRepository: deps.chatRepository,
        moderator: deps.chatModerator,
        eventBus: deps.eventBus,
        auth,
      })
    );
  }

  if (deps.askMatchService) {
    apiRouter.use('/matches', createAskRouter(deps.askMatchService));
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
