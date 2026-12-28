import {z} from 'zod';
import type {AIProvider} from './ai/types';
import type {Catalog} from './catalog';
import {buildSystemPrompt} from './prompts';
import type {ChatStore, Coordinator, StoredMessage} from './store/types';

export const HISTORY_LIMIT = 20;
// Must exceed the provider's worst-case call time (see ai/anthropic.ts) so one message never gets two AI calls.
const LOCK_TTL_SECONDS = 180;
const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

export const chatRequestSchema = z.object({
  clientMessageId: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
  threadId: z.string().min(1).max(200),
  lessonId: z.string().min(1).max(100),
  problemSlug: z.string().max(100).optional(),
  mode: z.enum(['discuss', 'critique']).default('discuss'),
  /** Heading text of the lesson section the question is about (per-section chat). */
  lessonVersion: z.number().int().positive().optional(),
  section: z.string().trim().max(200).optional(),
  message: z.string().trim().min(1).max(8000),
  createdAt: z
    .number()
    .int()
    .positive()
    .refine(t => t <= Date.now() + MAX_CLOCK_SKEW_MS, 'createdAt is in the future')
    .optional(),
});
export type ChatInput = z.infer<typeof chatRequestSchema>;

export type ChatOutcome =
  | {kind: 'ok'; reply: string; replyId: string; cached: boolean}
  | {kind: 'bad_request'; error: string}
  | {kind: 'busy'}
  | {kind: 'rate_limited'};

export interface ChatDeps {
  catalog: Catalog;
  store: ChatStore;
  coordinator: Coordinator;
  provider: AIProvider;
  maxTokens: number;
  rateLimitPerMinute: number;
  now?: () => Date;
}

export async function handleChat(input: ChatInput, deps: ChatDeps): Promise<ChatOutcome> {
  const now = deps.now ?? (() => new Date());
  // Use the version the phone shows: after a revert (or a refresh the phone declined because the
  // lesson is protected) that is the bundled lesson, not the newer AI version.
  const latest = deps.catalog.getLesson(input.lessonId);
  const bundled = deps.catalog.bundledLesson(input.lessonId);
  const lesson =
    input.lessonVersion !== undefined && bundled && input.lessonVersion <= bundled.version ? bundled : latest;
  if (!lesson) return {kind: 'bad_request', error: `unknown lessonId "${input.lessonId}"`};
  const problem = input.problemSlug ? deps.catalog.getProblem(input.problemSlug) : undefined;
  if (input.problemSlug && !problem) return {kind: 'bad_request', error: `unknown problemSlug "${input.problemSlug}"`};

  // Idempotency: a retried queued message returns the reply we already paid for.
  const existing = await deps.store.findReply(input.clientMessageId);
  if (existing) return {kind: 'ok', reply: existing.content, replyId: existing.clientMessageId, cached: true};

  const minute = Math.floor(now().getTime() / 60_000);
  if ((await deps.coordinator.hit(`rl:chat:${minute}`, 60)) > deps.rateLimitPerMinute) return {kind: 'rate_limited'};

  const lockKey = `chat:lock:${input.clientMessageId}`;
  const lockToken = await deps.coordinator.acquire(lockKey, LOCK_TTL_SECONDS);
  if (!lockToken) return {kind: 'busy'};
  try {
    // Re-check after taking the lock in case a concurrent request just finished.
    const raced = await deps.store.findReply(input.clientMessageId);
    if (raced) return {kind: 'ok', reply: raced.content, replyId: raced.clientMessageId, cached: true};

    const history = await deps.store.history(input.threadId, HISTORY_LIMIT);
    const result = await deps.provider.chat({
      system: buildSystemPrompt(lesson, input.mode, problem, input.section),
      messages: [
        ...history.map(m => ({role: m.role, content: m.content})),
        {role: 'user' as const, content: input.message},
      ],
      maxTokens: deps.maxTokens,
    });

    const base = {threadId: input.threadId, lessonId: input.lessonId, problemSlug: input.problemSlug, mode: input.mode};
    const userAt = input.createdAt ? new Date(input.createdAt) : now();
    const user: StoredMessage = {...base, clientMessageId: input.clientMessageId, role: 'user', content: input.message, createdAt: userAt};
    const reply: StoredMessage = {
      ...base,
      clientMessageId: `${input.clientMessageId}-reply`,
      replyTo: input.clientMessageId,
      role: 'assistant',
      content: result.truncated ? `${result.text}\n\n_(Reply cut off at the length limit. Ask me to continue.)_` : result.text,
      provider: deps.provider.name,
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      // Keep the reply after the question even if the phone clock is ahead of the server.
      createdAt: new Date(Math.max(now().getTime(), userAt.getTime() + 1)),
    };
    await deps.store.saveExchange(user, reply);
    return {kind: 'ok', reply: reply.content, replyId: reply.clientMessageId, cached: false};
  } finally {
    // The reply is already saved; a failed release only delays a retry until the TTL expires.
    await deps.coordinator.release(lockKey, lockToken).catch(err => console.error('lock release failed', err));
  }
}
