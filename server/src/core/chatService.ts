import { Pool } from 'pg';
import { AppError } from '../middleware/errorHandler';

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationSource: 'llm' | 'local_fallback';
  createdAt: string;
}

export interface SaveChatMessageInput {
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationSource: 'llm' | 'local_fallback';
}

export interface ChatRepository {
  ensureMatchExists(matchId: string): Promise<void>;
  saveMessage(input: SaveChatMessageInput): Promise<ChatMessageRecord>;
  getRecentMessages(matchId: string, limit?: number): Promise<ChatMessageRecord[]>;
}

interface ChatRow {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  moderation_source: 'llm' | 'local_fallback';
  created_at: Date;
}

function mapChatRow(row: ChatRow): ChatMessageRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    userName: row.user_name,
    text: row.text,
    moderationSource: row.moderation_source,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export class PostgresChatRepository implements ChatRepository {
  constructor(private readonly pool: Pool) {}

  async ensureMatchExists(matchId: string): Promise<void> {
    const res = await this.pool.query('SELECT 1 FROM matches WHERE id = $1', [matchId]);
    if (!res.rowCount) {
      throw new AppError(404, `Match '${matchId}' not found`);
    }
  }

  async saveMessage(input: SaveChatMessageInput): Promise<ChatMessageRecord> {
    const res = await this.pool.query<ChatRow>(
      `INSERT INTO chat_messages (match_id, user_id, user_name, text, moderation_source)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, match_id, user_id, user_name, text, moderation_source, created_at`,
      [input.matchId, input.userId, input.userName, input.text, input.moderationSource]
    );
    return mapChatRow(res.rows[0]);
  }

  async getRecentMessages(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    await this.ensureMatchExists(matchId);
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100);
    const res = await this.pool.query<ChatRow>(
      `SELECT id, match_id, user_id, user_name, text, moderation_source, created_at
       FROM chat_messages
       WHERE match_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [matchId, safeLimit]
    );
    return res.rows.reverse().map(mapChatRow);
  }
}
