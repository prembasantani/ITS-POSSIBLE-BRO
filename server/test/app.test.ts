import request from 'supertest';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createApp} from '../src/app';
import type {AIProvider, ChatRequest} from '../src/ai/types';
import {createCatalog} from '../src/catalog';
import {MemoryChatStore, MemoryContentStore, MemoryCoordinator} from '../src/store/memory';

const TOKEN = 'test-token-0123456789';
const auth = {Authorization: `Bearer ${TOKEN}`};

class FakeProvider implements AIProvider {
  readonly name = 'fake';
  calls: ChatRequest[] = [];
  failNext = false;
  truncateNext = false;
  async chat(req: ChatRequest) {
    this.calls.push(req);
    if (this.failNext) {
      this.failNext = false;
      throw new Error('provider down');
    }
    const truncated = this.truncateNext;
    this.truncateNext = false;
    return {text: `answer ${this.calls.length}`, model: 'fake-1', inputTokens: 1, outputTokens: 1, truncated};
  }
}

const catalog = createCatalog({
  lessons: [
    {id: 'dsa-two-pointers', track: 'dsa', module: 'Arrays', order: 1, title: 'Two Pointers', summary: 's', body: 'LESSON BODY TEXT', problems: ['3sum']},
  ],
  problems: [{slug: '3sum', title: '3Sum', difficulty: 'Medium', lessonId: 'dsa-two-pointers'}],
});

let provider: FakeProvider;
let store: MemoryChatStore;
let coordinator: MemoryCoordinator;
let app: ReturnType<typeof createApp>;

function build(rateLimitPerMinute = 30) {
  provider = new FakeProvider();
  store = new MemoryChatStore();
  coordinator = new MemoryCoordinator();
  app = createApp({
    appToken: TOKEN,
    contentStore: new MemoryContentStore(),
    catalog,
    store,
    coordinator,
    provider,
    maxTokens: 100,
    rateLimitPerMinute,
    health: async () => ({mongo: true, redis: true}),
  });
}

const msg = (id: string, extra: Record<string, unknown> = {}) => ({
  clientMessageId: id,
  threadId: 'dsa-two-pointers',
  lessonId: 'dsa-two-pointers',
  message: 'Why does sorting help?',
  ...extra,
});

beforeEach(() => build());

describe('auth', () => {
  it('allows /health without a token', async () => {
    await request(app).get('/health').expect(200, {ok: true, mongo: true, redis: true});
  });

  it('/health names the dependency that is down', async () => {
    app = createApp({
      appToken: TOKEN, contentStore: new MemoryContentStore(), catalog, store, coordinator, provider, maxTokens: 100, rateLimitPerMinute: 30,
      health: async () => ({mongo: true, redis: false}),
    });
    const res = await request(app).get('/health').expect(503);
    expect(res.body.error).toBe('Redis unreachable');
  });

  it('rejects API calls without the right token', async () => {
    await request(app).post('/api/chat').send(msg('aaaaaaaa1')).expect(401);
    await request(app).post('/api/chat').set({Authorization: 'Bearer wrong'}).send(msg('aaaaaaaa1')).expect(401);
    expect(provider.calls).toHaveLength(0);
  });
});

describe('POST /api/chat', () => {
  it('puts the lesson in the system prompt and returns the reply', async () => {
    const res = await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(200);
    expect(res.body).toEqual({reply: 'answer 1', replyId: 'aaaaaaaa1-reply', cached: false});
    expect(provider.calls[0].system).toContain('LESSON BODY TEXT');
    expect(provider.calls[0].system).toContain('Mode: discussion');
  });

  it('is idempotent: a retried message does not call the AI again', async () => {
    await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(200);
    const again = await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(200);
    expect(again.body).toMatchObject({reply: 'answer 1', cached: true});
    expect(provider.calls).toHaveLength(1);
    expect(store.messages).toHaveLength(2);
  });

  it('sends earlier thread messages as history', async () => {
    await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(200);
    await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa2', {message: 'And duplicates?'})).expect(200);
    expect(provider.calls[1].messages.map(m => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(provider.calls[1].messages[2].content).toBe('And duplicates?');
  });

  it('uses critique mode with problem context', async () => {
    await request(app)
      .post('/api/chat')
      .set(auth)
      .send(msg('aaaaaaaa1', {threadId: 'problem:3sum', mode: 'critique', problemSlug: '3sum'}))
      .expect(200);
    expect(provider.calls[0].system).toContain('approach critique');
    expect(provider.calls[0].system).toContain('leetcode.com/problems/3sum');
  });

  it('rejects unknown lessons and bad bodies', async () => {
    await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1', {lessonId: 'nope'})).expect(400);
    await request(app).post('/api/chat').set(auth).send({message: 'hi'}).expect(400);
    expect(provider.calls).toHaveLength(0);
  });

  it('returns 409 while the same message is in flight', async () => {
    await coordinator.acquire('chat:lock:aaaaaaaa1');
    await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(409);
  });

  it('returns 502 on provider failure, caches nothing, and succeeds on retry', async () => {
    provider.failNext = true;
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {});
    await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(502);
    silence.mockRestore();
    expect(store.messages).toHaveLength(0);
    expect(coordinator.locks.size).toBe(0);
    const res = await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(200);
    expect(res.body.cached).toBe(false);
  });

  it('maps AI provider 4xx errors (bad key, unknown model) to a retryable 502', async () => {
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {});
    provider.chat = async () => {
      throw Object.assign(new Error('invalid x-api-key'), {status: 401});
    };
    const res = await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(502);
    expect(res.body.error).not.toContain('invalid x-api-key');
    expect(silence).toHaveBeenCalled();
    silence.mockRestore();
  });

  it('keeps 413 for oversized bodies', async () => {
    await request(app)
      .post('/api/chat')
      .set(auth)
      .send(msg('aaaaaaaa1', {message: 'x'.repeat(1_100_000)}))
      .expect(413);
  });

  it('marks truncated replies', async () => {
    provider.truncateNext = true;
    const res = await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(200);
    expect(res.body.reply).toContain('cut off at the length limit');
  });

  it('rejects createdAt far in the future', async () => {
    await request(app)
      .post('/api/chat')
      .set(auth)
      .send(msg('aaaaaaaa1', {createdAt: Date.now() + 10 * 24 * 3600 * 1000}))
      .expect(400);
  });

  it('returns 400, not a retryable 502, for malformed JSON', async () => {
    await request(app).post('/api/chat').set(auth).set('Content-Type', 'application/json').send('{bad').expect(400);
  });

  it('rate limits', async () => {
    build(1);
    await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(200);
    await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa2')).expect(429);
  });
});

describe('history and progress', () => {
  it('returns thread history', async () => {
    await request(app).post('/api/chat').set(auth).send(msg('aaaaaaaa1')).expect(200);
    const res = await request(app).get('/api/chat/dsa-two-pointers').set(auth).expect(200);
    expect(res.body.messages.map((m: {role: string}) => m.role)).toEqual(['user', 'assistant']);
  });

  it('saves and returns a progress snapshot', async () => {
    await request(app).put('/api/progress').set(auth).send({lessons: {a: 'done'}, problems: {}}).expect(200);
    const res = await request(app).get('/api/progress').set(auth).expect(200);
    expect(res.body.snapshot.lessons).toEqual({a: 'done'});
  });
});
