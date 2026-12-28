import type {ChatRole} from '../ai/types';
import type {Lesson} from '../catalog';
import type {ChatMode} from '../prompts';

export interface StoredMessage {
  clientMessageId: string;
  threadId: string;
  lessonId: string;
  problemSlug?: string;
  mode: ChatMode;
  role: ChatRole;
  content: string;
  replyTo?: string;
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  createdAt: Date;
}

export interface ProgressSnapshot {
  lessons: Record<string, unknown>;
  problems: Record<string, unknown>;
  updatedAt: Date;
}

export interface ChatStore {
  /** The assistant reply to a given user message, if one was already produced. */
  findReply(userClientMessageId: string): Promise<StoredMessage | null>;
  /** Most recent `limit` messages of a thread, oldest first. */
  history(threadId: string, limit: number): Promise<StoredMessage[]>;
  /** Stores a user message and its reply. Safe to call twice for the same ids. */
  saveExchange(user: StoredMessage, reply: StoredMessage): Promise<void>;
  getProgress(): Promise<ProgressSnapshot | null>;
  saveProgress(snapshot: ProgressSnapshot): Promise<void>;
}

/** Short-lived locks and counters (Redis in production). */
export interface Coordinator {
  /** Takes a lock. Returns an owner token, or null if someone else holds it. */
  acquire(key: string, ttlSeconds: number): Promise<string | null>;
  /** Releases the lock only if `token` still owns it. */
  release(key: string, token: string): Promise<void>;
  /** Increments a fixed-window counter and returns the new count. */
  hit(key: string, windowSeconds: number): Promise<number>;
}

export interface StudyPlan {
  createdAt: number;
  summary: string;
  achieved: string[];
  gaps: {area: string; why: string; priority: 'high' | 'medium' | 'low'}[];
  nextSteps: {lessonId: string; why: string}[];
  newLessons: {id: string; title: string; why: string}[];
  refreshed: {id: string; title: string; why: string}[];
}

export type SyncJobStatus = 'idle' | 'running' | 'failed';

export interface SyncState {
  status: SyncJobStatus;
  /** Epoch ms. */
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  plan: StudyPlan | null;
}

/** AI-generated lessons and the AI sync job state (MongoDB in production). */
export interface ContentStore {
  /** Stores one version of an AI lesson. Saving the same id + version twice overwrites it. */
  saveAiLesson(lesson: Lesson): Promise<void>;
  /** Latest version of every AI lesson. */
  listAiLessons(): Promise<Lesson[]>;
  getSyncState(): Promise<SyncState>;
  /** Merges fields into the state. A key present with value undefined clears that field. */
  setSyncState(patch: Partial<SyncState>): Promise<void>;
}
