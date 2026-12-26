import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import WebSocket from 'ws';
import { LlmClient } from '../../src/ai/llmClient';
import { ChatModerator } from '../../src/ai/moderation';
import { createApp } from '../../src/app';
import { ChatMessageRecord, ChatRepository, SaveChatMessageInput } from '../../src/core/chatService';
import { InMemoryEventBus } from '../../src/core/eventBus';
import { WsHub } from '../../src/core/wsHub';
import { hashPassword, signAccessToken } from '../../src/middleware/auth';
import { AppError } from '../../src/middleware/errorHandler';
import { CreateUserInput, UserRecord, UserRepository } from '../../src/repositories/userRepository';

const TEST_SECRET = 'chat-contract-test-secret-minimum-32-chars';

class InMemoryUserRepo implements UserRepository {
  private readonly users = new Map<string, UserRecord>();

  async findByEmail(email: string): Promise<UserRecord | null> {
    const t = email.trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.email.toLowerCase() === t) return u;
    }
    return null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    return this.users.get(id) ?? null;
  }

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const rec: UserRecord = {
      id: crypto.randomUUID(),
      email: input.email.trim().toLowerCase(),
      passwordHash: input.passwordHash,
      name: input.name.trim(),
      role: input.role,
      createdAt: new Date(),
    };
    this.users.set(rec.id, rec);
    return rec;
  }
}

class InMemoryChatRepo implements ChatRepository {
  public readonly messages: ChatMessageRecord[] = [];

  async ensureMatchExists(matchId: string): Promise<void> {
    if (matchId !== 'demo') throw new AppError(404, `Match '${matchId}' not found`);
  }

  async saveMessage(input: SaveChatMessageInput): Promise<ChatMessageRecord> {
    const rec: ChatMessageRecord = {
      id: crypto.randomUUID(),
      matchId: input.matchId,
      userId: input.userId,
      userName: input.userName,
      text: input.text,
      moderationSource: input.moderationSource,
      createdAt: new Date().toISOString(),
    };
    this.messages.push(rec);
    return rec;
  }

  async getRecentMessages(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    await this.ensureMatchExists(matchId);
    return this.messages.filter((m) => m.matchId === matchId).slice(-limit);
  }
}

describe('Phase 5 Fan Chat, Rate Limiting, Moderation & WS leaderboard tests', () => {
  let server: http.Server;
  let baseUrl: string;
  let wsUrl: string;
  let fanToken: string;
  let chatRepo: InMemoryChatRepo;
  let eventBus: InMemoryEventBus;
  let wsHub: WsHub;

  beforeEach(async () => {
    const userRepo = new InMemoryUserRepo();
    chatRepo = new InMemoryChatRepo();
    eventBus = new InMemoryEventBus();

    const fan = await userRepo.createUser({
      email: 'fan@example.com',
      passwordHash: await hashPassword('pass1234'),
      name: 'Cricket Fan',
      role: 'fan',
    });
    fanToken = signAccessToken(
      { id: fan.id, email: fan.email, name: fan.name, role: 'fan' },
      TEST_SECRET,
      '1h'
    );

    const fakeLlm: LlmClient = {
      isConfigured: true,
      async generateText(req) {
        const flagged = req.userPrompt.toLowerCase().includes('subtle-toxic-token');
        return {
          text: JSON.stringify({
            flagged,
            category: flagged ? 'harassment' : 'none',
            reason: flagged ? 'Subtle harassment detected' : '',
          }),
          provider: 'gemini',
          model: 'fake',
        };
      },
    };

    const app = createApp({
      userRepository: userRepo,
      chatRepository: chatRepo,
      chatModerator: new ChatModerator(fakeLlm),
      eventBus,
      checkHealth: async () => true,
      jwtSecret: TEST_SECRET,
      jwtExpiresIn: '1h',
      clientDistPath: 'nonexistent-dist-for-api-tests',
    });

    server = http.createServer(app);
    wsHub = new WsHub(server, eventBus, {
      async getBallsSince() {
        return [];
      },
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`;
  });

  afterEach(async () => {
    await wsHub.close();
    await eventBus.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('requires auth, validates input, persists clean chat, and delivers it over WebSocket', async () => {
    const noAuth = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Hello' }),
    });
    assert.equal(noAuth.status, 401);

    const emptyText = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fanToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: '   ' }),
    });
    assert.equal(emptyText.status, 400);

    const received: Array<{ type: string; message?: { text: string } }> = [];
    const ws = new WebSocket(wsUrl);
    ws.on('message', (raw) => received.push(JSON.parse(raw.toString())));
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    await new Promise((r) => setTimeout(r, 40));

    const ok = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fanToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'What a fantastic shot!' }),
    });
    assert.equal(ok.status, 201);
    assert.equal(chatRepo.messages.length, 1);

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(received.length, 1);
    assert.equal(received[0].type, 'chat');
    assert.equal(received[0].message?.text, 'What a fantastic shot!');

    ws.close();
  });

  it('blocks abusive messages (deterministic and LLM) with HTTP 422 without persisting or broadcasting', async () => {
    const received: unknown[] = [];
    const ws = new WebSocket(wsUrl);
    ws.on('message', (raw) => received.push(JSON.parse(raw.toString())));
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    await new Promise((r) => setTimeout(r, 40));

    const localBlocked = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fanToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'You are a fucking idiot' }),
    });
    assert.equal(localBlocked.status, 422);

    const llmBlocked = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fanToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'subtle-toxic-token targeted insult' }),
    });
    assert.equal(llmBlocked.status, 422);

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(chatRepo.messages.length, 0);
    assert.equal(received.length, 0);

    ws.close();
  });

  it('enforces max 5 chat messages per 10 seconds per user with HTTP 429', async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { authorization: `Bearer ${fanToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ text: `Cheer #${i}` }),
      });
      assert.equal(res.status, 201);
    }

    const sixth = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fanToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Cheer #6' }),
    });
    assert.equal(sixth.status, 429);
    assert.ok(sixth.headers.get('retry-after'));
  });

  it('delivers post-commit Phase 4 leaderboard updates to connected WebSocket clients', async () => {
    const received: Array<{ type: string; leaderboard?: Array<{ rank: number; points: number }> }> = [];
    const ws = new WebSocket(wsUrl);
    ws.on('message', (raw) => received.push(JSON.parse(raw.toString())));
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    await new Promise((r) => setTimeout(r, 40));

    eventBus.publish('demo', {
      type: 'leaderboard',
      matchId: 'demo',
      leaderboard: [
        { rank: 1, userId: 'u1', name: 'Demo Fan', points: 13, predictionsScored: 2, exactHits: 1 },
      ],
    });

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(received.length, 1);
    assert.equal(received[0].type, 'leaderboard');
    assert.equal(received[0].leaderboard?.[0].points, 13);

    ws.close();
  });
});
