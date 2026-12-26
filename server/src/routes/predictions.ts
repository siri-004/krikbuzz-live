import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { PREDICTION_BUCKETS, PredictionRepository } from '../core/predictions';
import { AuthMiddleware } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

const submitPredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(50),
  bucket: z.enum(PREDICTION_BUCKETS),
});

export function createPredictionsRouter(
  predictionRepository: PredictionRepository,
  auth: AuthMiddleware
): Router {
  const router = Router();

  router.post(
    '/:id/predictions',
    auth.requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id.trim();
        const parsed = submitPredictionSchema.parse(req.body);
        const userId = req.user?.id;
        if (!userId) {
          throw new AppError(401, 'Authentication required');
        }

        const prediction = await predictionRepository.submitPrediction({
          matchId,
          userId,
          innings: parsed.innings as 1 | 2,
          over: parsed.over,
          bucket: parsed.bucket,
        });

        res.status(201).json({ prediction });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    '/:id/predictions/me',
    auth.requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id.trim();
        const userId = req.user?.id;
        if (!userId) {
          throw new AppError(401, 'Authentication required');
        }
        const predictions = await predictionRepository.getUserPredictions(matchId, userId);
        res.status(200).json({ predictions });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    '/:id/leaderboard',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id.trim();
        const leaderboard = await predictionRepository.getLeaderboard(matchId);
        res.status(200).json({ matchId, leaderboard });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
