import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';

let envLoaded = false;

function ensureEnvLoaded(): void {
  if (envLoaded) return;
  envLoaded = true;
  // Support running from either repo root or server/ workspace directory.
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
  dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
}

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((val) => val === 'true' || val === '1');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    ALLOWED_ORIGIN: z.string().trim().optional().default(''),
    DATABASE_URL: z.string().trim().default(''),
    DATABASE_SSL: booleanString,
    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
    JWT_EXPIRES_IN: z.string().trim().default('24h'),
    DEMO_MATCH_ID: z.string().trim().min(1).default('demo'),
    SIM_INTERVAL_MS: z.coerce.number().int().min(250).max(3000).default(3000),
    SIM_ENABLED: z
      .enum(['true', 'false', '1', '0'])
      .optional()
      .default('true')
      .transform((val) => val === 'true' || val === '1'),
    SIM_OVERS_PER_INNINGS: z.coerce.number().int().min(2).max(20).default(10),
    BALL_RETENTION_LIMIT: z.coerce.number().int().min(500).max(50000).default(5000),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && data.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET must be at least 32 characters in production',
      });
    }
    if (data.NODE_ENV !== 'test' && !data.DATABASE_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required outside test mode',
      });
    }
  });

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  allowedOrigin: string;
  databaseUrl: string;
  databaseSsl: boolean;
  jwtSecret: string;
  jwtExpiresIn: string;
  demoMatchId: string;
  simIntervalMs: number;
  simEnabled: boolean;
  simOversPerInnings: number;
  ballRetentionLimit: number;
}

export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const d = parsed.data;
  return {
    nodeEnv: d.NODE_ENV,
    port: d.PORT,
    allowedOrigin: d.ALLOWED_ORIGIN,
    databaseUrl: d.DATABASE_URL,
    databaseSsl: d.DATABASE_SSL,
    jwtSecret: d.JWT_SECRET,
    jwtExpiresIn: d.JWT_EXPIRES_IN,
    demoMatchId: d.DEMO_MATCH_ID,
    simIntervalMs: d.SIM_INTERVAL_MS,
    simEnabled: d.SIM_ENABLED,
    simOversPerInnings: d.SIM_OVERS_PER_INNINGS,
    ballRetentionLimit: d.BALL_RETENTION_LIMIT,
  };
}

export function loadConfig(): AppConfig {
  ensureEnvLoaded();
  return parseConfig(process.env);
}
