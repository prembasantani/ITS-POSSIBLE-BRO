import {open} from '@op-engineering/op-sqlite';

const db = open({name: 'its-possible.sqlite'});

export type LessonStatus = 'not_started' | 'in_progress' | 'done';
export type ProblemStatus = 'todo' | 'attempted' | 'solved' | 'revisit';
export type ChatMode = 'discuss' | 'critique';
export type MessageStatus =
  | 'queued'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'received';

export interface ChatMessage {
  id: string;
  threadId: string;
  lessonId: string;
  problemSlug: string | null;
  mode: ChatMode;
  role: 'user' | 'assistant';
  content: string;
  status: MessageStatus;
  error: string | null;
  attempts: number;
  createdAt: number;
}

export function initDb() {
  db.executeSync(`CREATE TABLE IF NOT EXISTS lesson_progress (
    lesson_id TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER)`);
  db.executeSync(`CREATE TABLE IF NOT EXISTS problem_status (
    slug TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at INTEGER NOT NULL)`);
  db.executeSync(`CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, lesson_id TEXT NOT NULL, problem_slug TEXT,
    mode TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL,
    error TEXT, created_at INTEGER NOT NULL)`);
  db.executeSync(
    'CREATE INDEX IF NOT EXISTS chat_thread_idx ON chat_messages (thread_id, created_at)',
  );
  db.executeSync(
    'CREATE INDEX IF NOT EXISTS chat_status_idx ON chat_messages (status, created_at)',
  );
  // v1 -> v2: count failed send attempts so one bad message can't block the queue forever.
  const cols = db.executeSync('PRAGMA table_info(chat_messages)').rows;
  if (!cols.some(c => c.name === 'attempts')) {
    db.executeSync(
      'ALTER TABLE chat_messages ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0',
    );
  }
  // A send interrupted by the app being killed goes back to the queue. The server is idempotent.
  db.executeSync(
    "UPDATE chat_messages SET status = 'queued' WHERE status = 'sending'",
  );
}

// ---------- lesson progress ----------

export function getLessonStatuses(): Record<string, LessonStatus> {
  const out: Record<string, LessonStatus> = {};
  for (const r of db.executeSync(
    'SELECT lesson_id, status FROM lesson_progress',
  ).rows) {
    out[r.lesson_id as string] = r.status as LessonStatus;
  }
  return out;
}

/** Marks a lesson in progress when first opened; never downgrades "done". */
export function markLessonOpened(id: string) {
  db.executeSync(
    "INSERT OR IGNORE INTO lesson_progress (lesson_id, status, updated_at) VALUES (?, 'in_progress', ?)",
    [id, Date.now()],
  );
}

export function setLessonStatus(id: string, status: LessonStatus) {
  const now = Date.now();
  db.executeSync(
    `INSERT INTO lesson_progress (lesson_id, status, updated_at, completed_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(lesson_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at,
       completed_at = excluded.completed_at`,
    [id, status, now, status === 'done' ? now : null],
  );
}

// ---------- problem status ----------

export function getProblemStatuses(): Record<string, ProblemStatus> {
  const out: Record<string, ProblemStatus> = {};
  for (const r of db.executeSync('SELECT slug, status FROM problem_status')
    .rows) {
    out[r.slug as string] = r.status as ProblemStatus;
  }
  return out;
}

export function setProblemStatus(slug: string, status: ProblemStatus) {
  db.executeSync(
    `INSERT INTO problem_status (slug, status, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    [slug, status, Date.now()],
  );
}

// ---------- chat ----------

const rowToMessage = (r: Record<string, unknown>): ChatMessage => ({
  id: r.id as string,
  threadId: r.thread_id as string,
  lessonId: r.lesson_id as string,
  problemSlug: (r.problem_slug as string | null) ?? null,
  mode: r.mode as ChatMode,
  role: r.role as 'user' | 'assistant',
  content: r.content as string,
  status: r.status as MessageStatus,
  error: (r.error as string | null) ?? null,
  attempts: Number(r.attempts ?? 0),
  createdAt: r.created_at as number,
});

export function listMessages(threadId: string): ChatMessage[] {
  return db
    .executeSync(
      'SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at, rowid',
      [threadId],
    )
    .rows.map(rowToMessage);
}

export function newId(): string {
  const rand = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `${Date.now().toString(36)}${rand}`;
}

export function addUserMessage(
  m: Pick<
    ChatMessage,
    'threadId' | 'lessonId' | 'problemSlug' | 'mode' | 'content'
  >,
) {
  const id = newId();
  db.executeSync(
    `INSERT INTO chat_messages (id, thread_id, lesson_id, problem_slug, mode, role, content, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'user', ?, 'queued', ?)`,
    [id, m.threadId, m.lessonId, m.problemSlug, m.mode, m.content, Date.now()],
  );
  return id;
}

/** Oldest message waiting to be sent. Messages are sent one at a time, in order. */
export function nextQueued(): ChatMessage | null {
  const r = db.executeSync(
    "SELECT * FROM chat_messages WHERE status = 'queued' ORDER BY created_at, rowid LIMIT 1",
  ).rows[0];
  return r ? rowToMessage(r) : null;
}

export function countQueued(): number {
  const r = db.executeSync(
    "SELECT COUNT(*) AS n FROM chat_messages WHERE status IN ('queued', 'sending')",
  ).rows[0];
  return Number(r?.n ?? 0);
}

/** Records a failed send attempt and returns the new attempt count. */
export function recordFailedAttempt(id: string, error: string): number {
  db.executeSync(
    "UPDATE chat_messages SET status = 'queued', error = ?, attempts = attempts + 1 WHERE id = ?",
    [error, id],
  );
  const r = db.executeSync('SELECT attempts FROM chat_messages WHERE id = ?', [
    id,
  ]).rows[0];
  return Number(r?.attempts ?? 0);
}

/** Manual retry from the chat screen: back to the queue with a fresh attempt count. */
export function resetForRetry(id: string) {
  db.executeSync(
    "UPDATE chat_messages SET status = 'queued', error = NULL, attempts = 0 WHERE id = ?",
    [id],
  );
}

export function setMessageStatus(
  id: string,
  status: MessageStatus,
  error: string | null = null,
) {
  db.executeSync(
    'UPDATE chat_messages SET status = ?, error = ? WHERE id = ?',
    [status, error, id],
  );
}

export function insertAssistantMessage(
  m: Omit<ChatMessage, 'role' | 'status' | 'error' | 'attempts'>,
) {
  db.executeSync(
    `INSERT OR IGNORE INTO chat_messages (id, thread_id, lesson_id, problem_slug, mode, role, content, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'assistant', ?, 'received', ?)`,
    [
      m.id,
      m.threadId,
      m.lessonId,
      m.problemSlug,
      m.mode,
      m.content,
      m.createdAt,
    ],
  );
}

/** Used to restore a thread from the server after a reinstall. */
export function insertRestoredMessage(
  m: Omit<ChatMessage, 'status' | 'error' | 'attempts'>,
) {
  db.executeSync(
    `INSERT OR IGNORE INTO chat_messages (id, thread_id, lesson_id, problem_slug, mode, role, content, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      m.id,
      m.threadId,
      m.lessonId,
      m.problemSlug,
      m.mode,
      m.role,
      m.content,
      m.role === 'user' ? 'sent' : 'received',
      m.createdAt,
    ],
  );
}
