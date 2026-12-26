import bcrypt from 'bcryptjs';
import { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt, { SignOptions } from 'jsonwebtoken';
import { PublicUser, UserRole } from '../repositories/userRepository';
import { AppError } from './errorHandler';

const BCRYPT_SALT_ROUNDS = 10;

export interface JwtPayloadClaims {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, BCRYPT_SALT_ROUNDS);
}

export async function verifyPassword(plainPassword: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plainPassword, hash);
}

export function signAccessToken(
  user: PublicUser,
  jwtSecret: string,
  expiresIn: string = '24h'
): string {
  const payload: JwtPayloadClaims = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
  const options: SignOptions = {
    algorithm: 'HS256',
    expiresIn: expiresIn as SignOptions['expiresIn'],
  };
  return jwt.sign(payload, jwtSecret, options);
}

export function verifyAccessToken(token: string, jwtSecret: string): JwtPayloadClaims {
  const decoded = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
  if (typeof decoded !== 'object' || decoded === null) {
    throw new AppError(401, 'Invalid authentication token');
  }
  const { sub, email, name, role } = decoded as Partial<JwtPayloadClaims>;
  if (
    typeof sub !== 'string' ||
    typeof email !== 'string' ||
    typeof name !== 'string' ||
    (role !== 'fan' && role !== 'admin')
  ) {
    throw new AppError(401, 'Invalid authentication token claims');
  }
  return { sub, email, name, role };
}

function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const parts = header.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1].trim()) {
    return null;
  }
  return parts[1].trim();
}

export interface AuthMiddleware {
  requireAuth: RequestHandler;
  requireRole: (...allowedRoles: UserRole[]) => RequestHandler;
}

export function createAuthMiddleware(
  jwtSecret: string,
  findUserById?: (id: string) => Promise<PublicUser | null>
): AuthMiddleware {
  const requireAuth: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      next(new AppError(401, 'Authentication required'));
      return;
    }

    try {
      const claims = verifyAccessToken(token, jwtSecret);
      req.user = {
        id: claims.sub,
        email: claims.email,
        name: claims.name,
        role: claims.role,
      };
      next();
    } catch {
      next(new AppError(401, 'Invalid or expired authentication token'));
    }
  };

  const requireRole = (...allowedRoles: UserRole[]): RequestHandler => {
    return async (req: Request, _res: Response, next: NextFunction) => {
      if (!req.user) {
        next(new AppError(401, 'Authentication required'));
        return;
      }

      try {
        let effectiveUser: PublicUser = req.user;
        if (findUserById) {
          const fresh = await findUserById(req.user.id);
          if (!fresh) {
            next(new AppError(401, 'Account not found or no longer active'));
            return;
          }
          effectiveUser = fresh;
          req.user = fresh;
        }

        if (!allowedRoles.includes(effectiveUser.role)) {
          next(new AppError(403, 'Forbidden: insufficient permissions'));
          return;
        }
        next();
      } catch (err) {
        next(err);
      }
    };
  };

  return { requireAuth, requireRole };
}
