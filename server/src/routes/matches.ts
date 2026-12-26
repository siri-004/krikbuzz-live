import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { MatchRepository } from '../core/ballService';
import { DeliveryOutcome } from '../core/scoring';
import { AuthMiddleware } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

const simulateOverrideSchema = z
  .object({
    runsBat: z.number().int().min(0).max(6).optional(),
    extraType: z.enum(['none', 'wide', 'noball', 'bye', 'legbye']).optional(),
    extraRuns: z.number().int().min(0).max(6).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.enum(['bowled', 'caught', 'lbw', 'run_out', 'stumped']).optional(),
    dismissedBatter: z.enum(['striker', 'non_striker']).optional(),
  })
  .optional();

function parseSinceQuery(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') {
    return 0;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new AppError(400, "Query parameter 'since' must be a non-negative integer");
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AppError(400, "Query parameter 'since' must be a valid non-negative integer");
  }
  return value;
}

export function createMatchesRouter(
  matchRepository: MatchRepository,
  auth: AuthMiddleware
): Router {
  const router = Router();

  router.get('/', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const matches = await matchRepository.listMatches();
      res.status(200).json({ matches });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/balls', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = req.params.id.trim();
      const since = parseSinceQuery(req.query.since);
      const balls = await matchRepository.getBallsSince(matchId, since);
      res.status(200).json({ balls });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/simulate',
    auth.requireAuth,
    auth.requireRole('admin'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id.trim();
        let overrideOutcome: DeliveryOutcome | undefined;

        if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
          const parsed = simulateOverrideSchema.parse(req.body);
          if (parsed) {
            overrideOutcome = {
              runsBat: parsed.runsBat ?? 0,
              extraType: parsed.extraType ?? 'none',
              extraRuns: parsed.extraRuns,
              isWicket: parsed.isWicket ?? false,
              wicketType: parsed.wicketType,
              dismissedBatter: parsed.dismissedBatter,
            };
          }
        }

        const event = await matchRepository.simulateNextBall(matchId, overrideOutcome);
        res.status(200).json({
          ball: event.ball,
          scoreboard: event.scoreboard,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
