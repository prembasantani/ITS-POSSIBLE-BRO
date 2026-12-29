import {getSettings} from './storage/settings';
import type {GoalProfile, StudyPlan, SyncJob} from './plan';
import type {ChatMode} from './storage/db';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** True when the same request may succeed later (offline, timeout, 5xx, 409, 429, 401). */
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
  auth = true,
): Promise<T> {
  const {serverUrl, token} = getSettings();
  if (!serverUrl || (auth && !token)) {
    throw new ApiError('Set the server URL and token in Settings', null, true);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${serverUrl}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? {Authorization: `Bearer ${token}`} : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError('No connection to the server', null, true);
  } finally {
    clearTimeout(timer);
  }

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`;
    // 400 means the request itself is wrong; everything else can be retried later.
    // 401 is kept retryable so queued messages wait until the token is fixed in Settings.
    throw new ApiError(
      res.status === 401 ? 'Wrong app token (check Settings)' : message,
      res.status,
      res.status !== 400,
    );
  }
  return body as T;
}

export interface ChatPayload {
  clientMessageId: string;
  threadId: string;
  lessonId: string;
  problemSlug?: string;
  /** Lesson section heading (max 200 chars) for per-section chats. */
  section?: string;
  /** Version of the lesson the phone shows, so the server uses the same text as context. */
  lessonVersion?: number;
  mode: ChatMode;
  message: string;
  createdAt: number;
}

// 170 s: longer than the server's 150 s AI call, so a slow answer arrives in one request.
export const postChat = (p: ChatPayload) =>
  request<{reply: string; replyId: string; cached: boolean}>(
    '/api/chat',
    {method: 'POST', body: JSON.stringify(p)},
    170_000,
  );

export const getChatHistory = (threadId: string) =>
  request<{
    messages: {
      id: string;
      role: 'user' | 'assistant';
      content: string;
      createdAt: number;
    }[];
  }>(`/api/chat/${encodeURIComponent(threadId)}`);

export const getHealth = () =>
  request<{ok: boolean; mongo: boolean; redis: boolean}>(
    '/health',
    {},
    10_000,
    false,
  );

export interface ProgressPayload {
  lessons: Record<string, string>;
  problems: Record<string, string>;
}

export const putProgress = (p: ProgressPayload) =>
  request<{ok: boolean; updatedAt: number}>('/api/progress', {
    method: 'PUT',
    body: JSON.stringify(p),
  });

export const getProgress = () =>
  request<{snapshot: (ProgressPayload & {updatedAt: string}) | null}>(
    '/api/progress',
  );

export interface SyncRequest {
  profile: GoalProfile;
  progress: {
    lessons: Record<string, string>;
    problems: Record<string, string>;
  };
  protectedIds: string[];
  have: Record<string, number>;
  generate: boolean;
  /** Learning notes per section, newest last (max 100). */
  notes?: {lessonId: string; section: string; body: string}[];
}

export interface SyncResponse {
  /** SyncedLesson[] per docs/SPEC.md 8.3; validated by applySyncedLessons. */
  lessons: unknown[];
  plan: StudyPlan | null;
  job: SyncJob;
}

export const postSync = (p: SyncRequest) =>
  request<SyncResponse>(
    '/api/sync',
    {method: 'POST', body: JSON.stringify(p)},
    30_000,
  );
