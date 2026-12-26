import { Request, Response, Router } from 'express';

export function createHealthRouter(checkHealth: () => Promise<boolean>): Router {
  const router = Router();

  router.get('/health', async (_req: Request, res: Response) => {
    const healthy = await checkHealth();
    if (!healthy) {
      res.status(503).json({ status: 'error' });
      return;
    }
    res.status(200).json({ status: 'ok' });
  });

  return router;
}
