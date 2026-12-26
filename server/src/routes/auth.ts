import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { hashPassword, signAccessToken, verifyPassword } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { toPublicUser, UserRepository } from '../repositories/userRepository';

const signupSchema = z.object({
  email: z.string().trim().email('Valid email is required').max(254),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  name: z.string().trim().min(1, 'Name is required').max(100),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').max(254),
  password: z.string().min(1, 'Password is required').max(128),
});

export interface AuthRouterDeps {
  userRepository: UserRepository;
  jwtSecret: string;
  jwtExpiresIn: string;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();

  router.post('/signup', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = signupSchema.parse(req.body);
      const email = parsed.email.toLowerCase();

      const existing = await deps.userRepository.findByEmail(email);
      if (existing) {
        throw new AppError(409, 'An account with this email already exists');
      }

      const passwordHash = await hashPassword(parsed.password);
      // Always assign 'fan' server-side; any client-supplied role is ignored.
      const created = await deps.userRepository.createUser({
        email,
        passwordHash,
        name: parsed.name,
        role: 'fan',
      });

      const user = toPublicUser(created);
      const token = signAccessToken(user, deps.jwtSecret, deps.jwtExpiresIn);

      res.status(201).json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = loginSchema.parse(req.body);
      const email = parsed.email.toLowerCase();

      const record = await deps.userRepository.findByEmail(email);
      if (!record) {
        throw new AppError(401, 'Invalid email or password');
      }

      const passwordMatches = await verifyPassword(parsed.password, record.passwordHash);
      if (!passwordMatches) {
        throw new AppError(401, 'Invalid email or password');
      }

      const user = toPublicUser(record);
      const token = signAccessToken(user, deps.jwtSecret, deps.jwtExpiresIn);

      res.status(200).json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
