import request from 'supertest';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createApp} from '../src/app';
import type {AIProvider, ChatRequest, ChatResult} from '../src/ai/types';
import {createCatalog, type Catalog, type Lesson} from '../src/catalog';
import {findSection} from '../src/prompts';
import {MemoryChatStore, MemoryContentStore, MemoryCoordinator} from '../src/store/memory';
import {
  extractJson,
  GENERATION_MAX_TOKENS_COURSE,
  handleSync,
  parseLessonReply,
  runSyncJob,
  SD_COURSE_SECTIONS,
  stripUnverifiedLinks,
  SYNC_COOLDOWN_MS,
  SYNC_LOCK_KEY,
  syncRequestSchema,
  type SyncDeps,
} from '../src/sync';

const TOKEN = 'test-token-0123456789';
const auth = {Authorization: `Bearer ${TOKEN}`};

const BODY = [
  '## Why it matters',
  'Sorted input lets two indexes move toward each other.',
  '## Core idea',
  'Move the pointer that can only make the answer better.',
  '```ts',
  '## not a heading inside code',
  '```',
  '## Complexity',
  'O(n) after an O(n log n) sort.',
].join('\n');

const LONG_MD = `SUMMARY: A generated lesson.\n## Why it matters\n${'Real content for the lesson. '.repeat(40)}\n## Practice\nDo it.`;

const ANALYSIS = {
  summary: 'Solid on arrays, weak on graphs.',
  achieved: ['Two pointers'],
  gaps: [{area: 'Graphs', why: 'No graph lessons done', priority: 'high'}],
  nextSteps: [
    {lessonId: 'dsa-two-pointers', why: 'revise'},
    {lessonId: 'new:Graph Basics', why: 'fill the gap'},
    {lessonId: 'does-not-exist', why: 'dropped'},
  ],
  newLessons: [{track: 'dsa', module: 'Graphs', title: 'Graph Basics', why: 'gap', outline: '- BFS\n- DFS'}],
  refresh: [
    {lessonId: 'sd-caching', why: 'outdated', focus: 'stampedes'},
    {lessonId: 'dsa-two-pointers', why: 'protected, must be ignored', focus: 'x'},
  ],
};

type Reply = string | (() => Promise<string>);

class ScriptedProvider implements AIProvider {
  readonly name = 'fake';
  calls: ChatRequest[] = [];
  analysis: Reply[] = [];
  lesson: Reply = LONG_MD;
  chatReply = 'chat answer';

  async chat(req: ChatRequest): Promise<ChatResult> {
    this.calls.push(req);
    let reply: Reply;
    if (req.system.includes('career coach')) {
      const next = this.analysis.shift();
      if (next === undefined) throw new Error('no scripted analysis left');
      reply = next;
    } else if (req.system.includes('You write lessons')) {
      reply = this.lesson;
    } else {
      reply = this.chatReply;
    }
    const text = typeof reply === 'string' ? reply : await reply();
    return {text, model: 'fake-1'};
  }
}

const lesson = (id: string, track: string, extra: Partial<Lesson> = {}) => ({
  id,
  track,
  module: 'M',
  order: 1,
  title: id,
  summary: 's',
  body: BODY,
  problems: [],
  ...extra,
});

let catalog: Catalog;
let provider: ScriptedProvider;
let store: MemoryChatStore;
let contentStore: MemoryContentStore;
let coordinator: MemoryCoordinator;
let deps: SyncDeps;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  catalog = createCatalog({
    lessons: [
      lesson('dsa-two-pointers', 'dsa', {problems: ['3sum']}),
      lesson('sd-caching', 'system-design', {version: 2, source: 'reviewed', order: 3, problems: []}),
    ],
    problems: [{slug: '3sum', title: '3Sum', difficulty: 'Medium', lessonId: 'dsa-two-pointers'}],
  });
  provider = new ScriptedProvider();
  store = new MemoryChatStore();
  contentStore = new MemoryContentStore();
  coordinator = new MemoryCoordinator();
  deps = {catalog, store, contentStore, coordinator, provider};
  app = createApp({
    ...deps,
    appToken: TOKEN,
    maxTokens: 100,
    rateLimitPerMinute: 30,
    health: async () => ({mongo: true, redis: true}),
  });
});

const body = (extra: Record<string, unknown> = {}) => ({
  profile: {experience: '6 years Node', strengths: 'APIs', weaknesses: 'graphs', target: 'SDE-2', timeline: 'April', notes: ''},
  progress: {lessons: {'dsa-two-pointers': 'done'}, problems: {'3sum': 'revisit'}},
  protectedIds: ['dsa-two-pointers'],
  have: {},
  generate: false,
  ...extra,
});
const input = (extra: Record<string, unknown> = {}) => syncRequestSchema.parse(body(extra));

function aiLesson(id: string, version: number): Lesson {
  return {...lesson(id, 'dsa'), version, source: 'ai', reason: 'r', createdAt: 1};
}

describe('POST /api/sync', () => {
  it('requires the token', async () => {
    await request(app).post('/api/sync').send(body()).expect(401);
  });

  it('rejects bad bodies', async () => {
    await request(app).post('/api/sync').set(auth).send(body({progress: {lessons: {a: 'finished'}, problems: {}}})).expect(400);
    await request(app)
      .post('/api/sync')
      .set(auth)
      .send(body({profile: {...body().profile, notes: 'x'.repeat(2001)}}))
      .expect(400);
  });

  it('saves the progress snapshot', async () => {
    await request(app).post('/api/sync').set(auth).send(body()).expect(200);
    expect(store.progress?.lessons).toEqual({'dsa-two-pointers': 'done'});
    expect(store.progress?.problems).toEqual({'3sum': 'revisit'});
  });

  it('returns AI lessons filtered by have and protectedIds, without starting a job', async () => {
    await contentStore.saveAiLesson(aiLesson('ai-a', 1));
    await contentStore.saveAiLesson(aiLesson('ai-b', 1));
    await contentStore.saveAiLesson(aiLesson('ai-b', 2));
    await contentStore.saveAiLesson(aiLesson('ai-c', 1));
    await contentStore.saveAiLesson(aiLesson('dsa-two-pointers', 2));
    const res = await request(app)
      .post('/api/sync')
      .set(auth)
      .send(body({have: {'ai-a': 1, 'ai-b': 1}}))
      .expect(200);
    expect(res.body.lessons.map((l: Lesson) => [l.id, l.version])).toEqual([
      ['ai-b', 2],
      ['ai-c', 1],
    ]);
    expect(res.body.plan).toBeNull();
    expect(res.body.job).toEqual({status: 'idle'});
    expect(provider.calls).toHaveLength(0);
  });

  it('starts a job on generate and reports it running to a second request', async () => {
    let finish!: (s: string) => void;
    provider.analysis.push(() => new Promise<string>(r => (finish = r)));
    const first = await request(app).post('/api/sync').set(auth).send(body({generate: true})).expect(200);
    expect(first.body.job.status).toBe('running');
    expect(typeof first.body.job.startedAt).toBe('number');

    const second = await request(app).post('/api/sync').set(auth).send(body({generate: true})).expect(200);
    expect(second.body.job.status).toBe('running');
    expect(provider.calls).toHaveLength(1);

    finish(JSON.stringify(ANALYSIS));
    await vi.waitFor(async () => expect((await contentStore.getSyncState()).status).toBe('idle'));
    expect(coordinator.locks.has(SYNC_LOCK_KEY)).toBe(false);

    const done = await request(app).post('/api/sync').set(auth).send(body()).expect(200);
    expect(done.body.job.status).toBe('idle');
    expect(done.body.plan.summary).toContain('weak on graphs');
    expect(done.body.lessons.map((l: Lesson) => l.id).sort()).toEqual(['ai-graph-basics', 'sd-caching']);
  });
});

describe('runSyncJob', () => {
  it('produces a plan, a new lesson and a refresh with version + 1', async () => {
    provider.analysis.push('Here you go:\n```json\n' + JSON.stringify(ANALYSIS) + '\n```');
    await runSyncJob(input(), deps);

    const state = await contentStore.getSyncState();
    expect(state.status).toBe('idle');
    expect(state.finishedAt).toBeTypeOf('number');
    const plan = state.plan!;
    expect(plan.newLessons).toEqual([{id: 'ai-graph-basics', title: 'Graph Basics', why: 'gap'}]);
    expect(plan.refreshed).toEqual([{id: 'sd-caching', title: 'sd-caching', why: 'outdated'}]);
    expect(plan.nextSteps.map(s => s.lessonId)).toEqual(['dsa-two-pointers', 'ai-graph-basics']);

    const created = catalog.getLesson('ai-graph-basics')!;
    expect(created).toMatchObject({track: 'dsa', module: 'Graphs', order: 900, version: 1, source: 'ai', summary: 'A generated lesson.'});
    expect(created.body.startsWith('## Why it matters')).toBe(true);

    const refreshed = catalog.getLesson('sd-caching')!;
    expect(refreshed).toMatchObject({version: 3, basedOnVersion: 2, source: 'ai', order: 3, module: 'M', reason: 'outdated'});
    expect(catalog.bundledLesson('sd-caching')!.version).toBe(2);

    // Analysis + one generation per lesson; the refresh prompt carries the current body.
    expect(provider.calls).toHaveLength(3);
    const refreshCall = provider.calls.find(c => c.messages[0].content.includes('Rewrite this lesson'))!;
    expect(refreshCall.messages[0].content).toContain('Move the pointer');
    expect(refreshCall.system).toContain('## Trade-offs');
    const newCall = provider.calls.find(c => c.messages[0].content.includes('Write a new lesson'))!;
    expect(newCall.system).toContain('## Complexity');
    // The analysis sees protection flags and weak problems.
    const analysisInput = JSON.parse(provider.calls[0].messages[0].content);
    expect(analysisInput.lessons.find((l: {id: string}) => l.id === 'dsa-two-pointers').protected).toBe(true);
    expect(analysisInput.progress.weakProblems).toEqual([{slug: '3sum', title: '3Sum', status: 'revisit'}]);
  });

  it('never refreshes a protected lesson even if the AI asks for it', async () => {
    provider.analysis.push(JSON.stringify({...ANALYSIS, newLessons: [], refresh: [{lessonId: 'dsa-two-pointers', why: 'w', focus: 'f'}]}));
    await runSyncJob(input(), deps);
    expect(catalog.getLesson('dsa-two-pointers')!.version).toBe(1);
    expect(contentStore.lessons).toHaveLength(0);
    expect((await contentStore.getSyncState()).plan!.refreshed).toEqual([]);
    expect(provider.calls).toHaveLength(1);
  });

  it('gives a numbered id when the slug is taken', async () => {
    catalog.upsertAiLesson(aiLesson('ai-graph-basics', 1));
    provider.analysis.push(JSON.stringify({...ANALYSIS, refresh: []}));
    await runSyncJob(input(), deps);
    expect(catalog.getLesson('ai-graph-basics-2')!.order).toBe(901);
  });

  it('retries once with the error after invalid JSON', async () => {
    provider.analysis.push('not json at all', JSON.stringify(ANALYSIS));
    await runSyncJob(input(), deps);
    expect((await contentStore.getSyncState()).status).toBe('idle');
    const retry = provider.calls[1];
    expect(retry.messages.map(m => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(retry.messages[2].content).toContain('not valid');
  });

  it('fails after two invalid replies', async () => {
    provider.analysis.push('{"summary": 1}', 'still bad');
    await runSyncJob(input(), deps);
    const state = await contentStore.getSyncState();
    expect(state.status).toBe('failed');
    expect(state.error).toContain('not valid JSON twice');
  });

  it('skips a too-short lesson and notes it in the plan', async () => {
    provider.lesson = 'SUMMARY: tiny\n## Why it matters\nshort';
    provider.analysis.push(JSON.stringify({...ANALYSIS, refresh: []}));
    await runSyncJob(input(), deps);
    const plan = (await contentStore.getSyncState()).plan!;
    expect(plan.newLessons).toEqual([]);
    expect(plan.summary).toContain('Not generated this time: Graph Basics (the reply was too short)');
    expect(plan.nextSteps.map(s => s.lessonId)).toEqual(['dsa-two-pointers']);
  });

  it('records a failure and releases the lock when the provider throws', async () => {
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {});
    provider.analysis.push(() => Promise.reject(new Error('secret provider detail')));
    const {response, job} = await handleSync(input({generate: true}), deps);
    expect(response.job.status).toBe('running');
    await job;
    silence.mockRestore();
    const state = await contentStore.getSyncState();
    expect(state.status).toBe('failed');
    expect(state.error).not.toContain('secret');
    expect(coordinator.locks.has(SYNC_LOCK_KEY)).toBe(false);
  });

  it('makes AI lessons available to chat after the job', async () => {
    provider.analysis.push(JSON.stringify(ANALYSIS));
    await runSyncJob(input(), deps);
    const res = await request(app)
      .post('/api/chat')
      .set(auth)
      .send({clientMessageId: 'cccccccc1', threadId: 'ai-graph-basics', lessonId: 'ai-graph-basics', message: 'BFS or DFS?'})
      .expect(200);
    expect(res.body.reply).toBe('chat answer');
    expect(provider.calls.at(-1)!.system).toContain('Real content for the lesson.');
  });
});

describe('curated course lessons', () => {
  it('are never AI-refreshed and are marked protected in the analysis index', async () => {
    const curatedCatalog = createCatalog({
      lessons: [
        lesson('dsa-two-pointers', 'dsa', {problems: ['3sum']}),
        lesson('sd-caching', 'system-design', {version: 2, source: 'reviewed', order: 3, problems: [], kind: 'concept'} as Partial<Lesson>),
      ],
      problems: [{slug: '3sum', title: '3Sum', difficulty: 'Medium', lessonId: 'dsa-two-pointers'}],
    });
    const d = {...deps, catalog: curatedCatalog};
    provider.analysis.push(JSON.stringify(ANALYSIS)); // ANALYSIS asks to refresh sd-caching
    const plan = await runSyncJob(input({protectedIds: []}), d).then(() => contentStore.getSyncState().then(s => s.plan));
    expect(plan?.refreshed.map(r => r.id)).not.toContain('sd-caching');
    expect(curatedCatalog.getLesson('sd-caching')!.version).toBe(2);
    expect(provider.calls[0].messages[0].content).toMatch(/"id":"sd-caching"[^}]*"protected":true/);
  });
});

describe('learning notes', () => {
  it('sends the user\'s notes to the analysis call', async () => {
    provider.analysis.push(JSON.stringify(ANALYSIS));
    await runSyncJob(input({notes: [{lessonId: 'sd-caching', section: 'Core idea', body: 'Gaps: cache stampede'}]}), deps);
    const analysisCall = provider.calls[0];
    expect(analysisCall.system).toContain('learningNotes');
    expect(analysisCall.messages[0].content).toContain('Gaps: cache stampede');
  });

  it('rejects oversized notes', () => {
    expect(() => input({notes: [{lessonId: 'a', section: '', body: 'x'.repeat(2001)}]})).toThrow();
  });
});

describe('cost guard and lesson versions', () => {
  it('refuses a new generation job within the cooldown and says until when', async () => {
    provider.analysis.push(JSON.stringify(ANALYSIS));
    const first = await handleSync(input({generate: true}), deps);
    await first.job;
    const callsAfterFirst = provider.calls.length;
    const again = await request(app).post('/api/sync').set(auth).send(body({generate: true})).expect(200);
    expect(again.body.job.status).toBe('idle');
    expect(again.body.job.cooldownUntil).toBeGreaterThan(Date.now());
    expect(provider.calls).toHaveLength(callsAfterFirst);
  });

  it('allows a new job after the cooldown', async () => {
    provider.analysis.push(JSON.stringify(ANALYSIS), JSON.stringify(ANALYSIS));
    await (await handleSync(input({generate: true}), deps)).job;
    const later = {...deps, now: () => new Date(Date.now() + SYNC_COOLDOWN_MS + 1000)};
    const res = await handleSync(input({generate: true}), later);
    expect(res.job).toBeDefined();
    await res.job;
  });

  it('chat uses the lesson version the phone shows (bundled after a revert)', async () => {
    provider.analysis.push(JSON.stringify(ANALYSIS));
    await runSyncJob(input(), deps);
    expect(catalog.getLesson('sd-caching')!.version).toBe(3);
    const ask = (lessonVersion?: number) =>
      request(app)
        .post('/api/chat')
        .set(auth)
        .send({clientMessageId: `vv${lessonVersion ?? 0}vvvvvv`, threadId: 'sd-caching', lessonId: 'sd-caching', message: 'q', lessonVersion})
        .expect(200);
    await ask(2);
    expect(provider.calls.at(-1)!.system).toContain('Move the pointer that can only make the answer better.');
    await ask(3);
    expect(provider.calls.at(-1)!.system).toContain('Real content for the lesson.');
  });
});

describe('per-section chat', () => {
  it('adds the section as <focus_section>', async () => {
    await request(app)
      .post('/api/chat')
      .set(auth)
      .send({
        clientMessageId: 'dddddddd1',
        threadId: 'dsa-two-pointers#core-idea',
        lessonId: 'dsa-two-pointers',
        section: 'core IDEA',
        message: 'Explain simpler',
      })
      .expect(200);
    const system = provider.calls[0].system;
    expect(system).toContain('<focus_section title="Core idea">\nMove the pointer that can only make the answer better.');
    expect(system).toContain('## not a heading inside code\n```\n</focus_section>');
    expect(system).toContain('The question is about this section');
    expect(system).toContain('Sorted input lets');
  });

  it('ignores an unknown section', async () => {
    await request(app)
      .post('/api/chat')
      .set(auth)
      .send({clientMessageId: 'dddddddd2', threadId: 'dsa-two-pointers#x', lessonId: 'dsa-two-pointers', section: 'Nope', message: 'hi'})
      .expect(200);
    expect(provider.calls[0].system).not.toContain('focus_section');
  });

  it('finds the last section up to the end of the body', () => {
    expect(findSection(BODY, 'Complexity')).toEqual({title: 'Complexity', body: 'O(n) after an O(n log n) sort.'});
  });
});

describe('parsing helpers', () => {
  it('extracts JSON from fenced or chatty replies', () => {
    expect(extractJson('Sure!\n```json\n{"a": {"b": 1}}\n```\nDone.')).toEqual({a: {b: 1}});
    expect(() => extractJson('no braces')).toThrow();
  });

  it('strips fences, SUMMARY and front matter from lesson replies', () => {
    expect(parseLessonReply('```markdown\nSUMMARY: One line.\n---\nid: x\n---\n## Why\nbody\n```')).toEqual({
      summary: 'One line.',
      body: '## Why\nbody',
    });
  });
});

describe('System Design course generation', () => {
  const SD_ANALYSIS = {
    ...ANALYSIS,
    newLessons: [{track: 'system-design', module: 'Caching', title: 'Cache Stampedes', why: 'gap', outline: '- locks'}],
    refresh: [],
  };

  it('uses the 13 course sections, the no-URL rule and the course token budget', async () => {
    provider.analysis.push(JSON.stringify(SD_ANALYSIS));
    await runSyncJob(input(), deps);
    const call = provider.calls.find(c => c.messages[0].content.includes('Write a new lesson'))!;
    let at = -1;
    for (const s of SD_COURSE_SECTIONS) {
      const i = call.system.indexOf(`\n## ${s}\n`);
      expect(i, s).toBeGreaterThan(at);
      at = i;
    }
    expect(SD_COURSE_SECTIONS).toHaveLength(13);
    expect(call.system).toContain('NO URLs anywhere');
    expect(call.system).toContain('(search, unverified)');
    expect(call.system).toContain('Generic pattern:');
    expect(call.system).toContain('2,500-3,500 words');
    expect(call.system).not.toContain('## Core concepts');
    expect(call.maxTokens).toBe(GENERATION_MAX_TOKENS_COURSE);
  });

  it('keeps the old format for other tracks', async () => {
    provider.analysis.push(JSON.stringify({...ANALYSIS, refresh: []}));
    await runSyncJob(input(), deps);
    const call = provider.calls.find(c => c.messages[0].content.includes('Write a new lesson'))!;
    expect(call.system).toContain('## Complexity');
    expect(call.system).not.toContain("## What you'll learn");
    expect(call.maxTokens).toBe(8000);
  });

  it('saves AI lessons with no URLs except those the reviewed lesson already had', async () => {
    const kept = 'https://redis.io/docs/latest/develop/use/client-side-caching/';
    catalog = createCatalog({
      lessons: [lesson('sd-caching', 'system-design', {version: 2, source: 'reviewed', body: `${BODY}\nSee [Redis docs](${kept}).`})],
      problems: [],
    });
    deps = {...deps, catalog};
    provider.lesson =
      `SUMMARY: Caching.\n## What you'll learn\n${'Real content for the lesson. '.repeat(40)}\n` +
      `- [Redis docs](${kept}) (doc, needs network): kept as is\n` +
      '- [Made up post](https://blog.invented.dev/post) (blog): gone\n' +
      'Raw https://made-up.dev/path?q=1, and <https://auto.link/x> too.\n';
    provider.analysis.push(
      JSON.stringify({...SD_ANALYSIS, refresh: [{lessonId: 'sd-caching', why: 'w', focus: 'f'}]}),
    );
    await runSyncJob(input({protectedIds: []}), deps);
    expect(contentStore.lessons).toHaveLength(2);
    for (const saved of contentStore.lessons) {
      const urls = saved.body.match(/https?:\/\/[^\s)>]+/g) ?? [];
      const allowed = saved.id === 'sd-caching' ? [kept] : [];
      expect(urls.filter(u => !allowed.includes(u)), saved.id).toEqual([]);
      expect(saved.body).toContain('Made up post (unverified link)');
    }
    expect(contentStore.lessons.find(l => l.id === 'sd-caching')!.body).toContain(`[Redis docs](${kept})`);
    expect(contentStore.lessons.find(l => l.id !== 'sd-caching')!.body).toContain('Redis docs (unverified link)');
  });
});

describe('stripUnverifiedLinks', () => {
  const allowed = new Set(['https://a.com/ok', 'https://en.wikipedia.org/wiki/Paxos_(computer_science)']);

  it('keeps allowed markdown links and rewrites the rest as text', () => {
    expect(stripUnverifiedLinks('[A](https://a.com/ok) and [B](https://b.com/x "t").', allowed)).toBe(
      '[A](https://a.com/ok) and B (unverified link).',
    );
    expect(stripUnverifiedLinks('[Paxos](https://en.wikipedia.org/wiki/Paxos_(computer_science))', allowed)).toBe(
      '[Paxos](https://en.wikipedia.org/wiki/Paxos_(computer_science))',
    );
    expect(stripUnverifiedLinks('![diagram](https://img.com/a.png)', allowed)).toBe('diagram (unverified link)');
  });

  it('removes bare and autolinked URLs that are not allowed, keeping punctuation', () => {
    expect(stripUnverifiedLinks('Read https://a.com/ok. Not https://b.com/x, or <https://c.com>.', allowed)).toBe(
      'Read https://a.com/ok. Not , or .',
    );
    expect(stripUnverifiedLinks('(see https://b.com/x)', new Set())).toBe('(see )');
  });

  it('keeps local lab URLs and leaves text without links alone', () => {
    const lab = '```text\ncurl http://localhost:3000/health\n```';
    expect(stripUnverifiedLinks(lab, new Set())).toBe(lab);
    expect(stripUnverifiedLinks('no links [here] (really)', new Set())).toBe('no links [here] (really)');
  });
});
