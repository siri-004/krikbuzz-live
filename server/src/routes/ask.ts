import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AskMatchService } from '../ai/askMatch';
import { AppError } from '../middleware/errorHandler';
import { createRateLimitMiddleware } from '../middleware/rateLimit';

const askBodySchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Question must be at least 3 characters long')
    .max(300, 'Question must be at most 300 characters long'),
});

export function createAskRouter(askMatchService: AskMatchService): Router {
  const router = Router();

  const askRateLimit = createRateLimitMiddleware({
    maxRequests: 20,
    windowMs: 60_000,
    keyFn: (req: Request) => req.user?.id ?? req.ip ?? 'anonymous',
    unit: 'questions',
  });

  // POST /api/matches/:id/ask
  router.post(
    '/:id/ask',
    askRateLimit,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match ID is required');
        }

        const parsed = askBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(400, parsed.error.issues[0]?.message ?? 'Invalid question');
        }

        const result = await askMatchService.ask(matchId, parsed.data.question);
        res.status(200).json({
          answer: result.answer,
          status: result.status,
          grounded: result.grounded,
          source: result.source,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
