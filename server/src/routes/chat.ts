import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { ChatModerator } from '../ai/moderation';
import { ChatRepository } from '../core/chatService';
import { EventBus } from '../core/eventBus';
import { AuthMiddleware } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { createRateLimitMiddleware } from '../middleware/rateLimit';

const postChatSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message text cannot be empty')
    .max(300, 'Message text must be 300 characters or fewer'),
});

export interface ChatRouterDeps {
  chatRepository: ChatRepository;
  moderator: ChatModerator;
  eventBus: EventBus;
  auth: AuthMiddleware;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = Router();

  const chatRateLimit = createRateLimitMiddleware({
    maxRequests: deps.rateLimitMax ?? 5,
    windowMs: deps.rateLimitWindowMs ?? 10_000,
    keyFn: (req) => req.user?.id ?? req.ip ?? 'anonymous',
    unit: 'messages',
  });

  router.get('/:id/chat', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = req.params.id.trim();
      const rawLimit = req.query.limit;
      const limit =
        typeof rawLimit === 'string' && /^\d+$/.test(rawLimit) ? Number(rawLimit) : 50;
      const messages = await deps.chatRepository.getRecentMessages(matchId, limit);
      res.status(200).json({ messages });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/chat',
    deps.auth.requireAuth,
    chatRateLimit,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id.trim();
        const user = req.user;
        if (!user) {
          throw new AppError(401, 'Authentication required');
        }

        const parsed = postChatSchema.parse(req.body);
        await deps.chatRepository.ensureMatchExists(matchId);

        const modResult = await deps.moderator.moderate(parsed.text);
        if (!modResult.allowed) {
          throw new AppError(
            422,
            modResult.reason ?? 'Message rejected by moderation',
            'MODERATION_BLOCKED'
          );
        }

        const saved = await deps.chatRepository.saveMessage({
          matchId,
          userId: user.id,
          userName: user.name,
          text: parsed.text,
          moderationSource: modResult.source,
        });

        deps.eventBus.publish(matchId, {
          type: 'chat',
          matchId,
          message: {
            id: saved.id,
            matchId: saved.matchId,
            userId: saved.userId,
            userName: saved.userName,
            text: saved.text,
            createdAt: saved.createdAt,
          },
        });

        res.status(201).json({ message: saved });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
