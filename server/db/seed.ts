import { Pool } from 'pg';
import { loadConfig } from '../src/config';
import { hashPassword } from '../src/middleware/auth';
import { closePool, createPool } from './pool';

const TEAM_A_ROSTER = [
  'Aarav Kulkarni',
  'Rohan Nair',
  'Kabir Sharma',
  'Vikram Desai',
  'Ishaan Verma',
  'Devansh Rao',
  'Siddharth Menon',
  'Karan Joshi',
  'Nikhil Patel',
  'Arjun Iyer',
  'Varun Pillai',
];

const TEAM_B_ROSTER = [
  'Pranav Reddy',
  'Aditya Rao',
  'Harshvardhan Singh',
  'Raghav Bansal',
  'Tanmay Kapoor',
  'Yash Malhotra',
  'Dhruv Bhatia',
  'Anirudh Krishnan',
  'Surya Prakash',
  'Manav Tiwari',
  'Kunal Shetty',
];

async function upsertSeedUser(
  pool: Pool,
  email: string | undefined,
  password: string | undefined,
  name: string | undefined,
  role: 'admin' | 'fan'
): Promise<void> {
  if (!email || !password) {
    console.log(`[seed] Skipping ${role} seed (env credentials not provided).`);
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existing = await pool.query<{ id: string }>(
    'SELECT id FROM users WHERE LOWER(email) = LOWER($1)',
    [normalizedEmail]
  );

  if (existing.rowCount && existing.rowCount > 0) {
    console.log(`[seed] ${role} account already exists: ${normalizedEmail}`);
    return;
  }

  const passwordHash = await hashPassword(password);
  await pool.query(
    `INSERT INTO users (email, password_hash, name, role)
     VALUES ($1, $2, $3, $4)`,
    [normalizedEmail, passwordHash, (name ?? role).trim(), role]
  );
  console.log(`[seed] Created ${role} account: ${normalizedEmail}`);
}

async function runSeed(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config);

  try {
    await pool.query(
      `INSERT INTO matches (
         id, title, team_a, team_b, status, max_overs,
         match_round, current_innings, current_over, last_seq,
         team_a_roster, team_b_roster
       )
       VALUES ($1, $2, $3, $4, 'live', $5, 1, 1, 1, 0, $6::jsonb, $7::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        config.demoMatchId,
        'Coastal Strikers vs Deccan Mavericks',
        'Coastal Strikers',
        'Deccan Mavericks',
        config.simOversPerInnings,
        JSON.stringify(TEAM_A_ROSTER),
        JSON.stringify(TEAM_B_ROSTER),
      ]
    );
    console.log(`[seed] Ensured match '${config.demoMatchId}' exists.`);

    await upsertSeedUser(
      pool,
      process.env.SEED_ADMIN_EMAIL,
      process.env.SEED_ADMIN_PASSWORD,
      process.env.SEED_ADMIN_NAME ?? 'Match Admin',
      'admin'
    );

    await upsertSeedUser(
      pool,
      process.env.SEED_FAN_EMAIL,
      process.env.SEED_FAN_PASSWORD,
      process.env.SEED_FAN_NAME ?? 'Demo Fan',
      'fan'
    );

    console.log('[seed] Seeding completed successfully.');
  } catch (err) {
    console.error('[seed] Seeding failed:', err);
    process.exitCode = 1;
  } finally {
    await closePool(pool);
  }
}

runSeed();
